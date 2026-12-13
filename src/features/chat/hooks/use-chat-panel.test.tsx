import type { ChatMessage } from '@lib-types/chat';
import { act, renderHook } from '@testing-library/react';

const startSpy = jest.fn();
const abortSpy = jest.fn();
let streamsValue: ReadonlyMap<
  string,
  { status: string; text: string; error: Error | null }
> = new Map();

jest.mock('@hooks/use-momo-stream', () => ({
  __esModule: true,
  useMomoStream: () => ({
    streams: streamsValue,
    start: startSpy,
    abort: abortSpy,
  }),
}));

// Stub realtime/sync hooks. The panel hook mounts them unconditionally but
// they require a realtime provider; the send/retry behaviour we are testing
// is independent of them, so a no-op shape is enough.
jest.mock('./use-household-realtime', () => ({
  useHouseholdRealtime: jest.fn(),
}));
jest.mock('./use-personal-realtime', () => ({
  usePersonalRealtime: jest.fn(),
}));
jest.mock('./use-personal-sync', () => ({
  usePersonalSync: () => ({ scheduleSync: jest.fn() }),
}));
jest.mock('./use-household-sync', () => ({
  useHouseholdSync: () => ({ scheduleSync: jest.fn() }),
}));

const sendChatMessageMock = jest.fn();
const getHistoryPageMock = jest.fn();
jest.mock('@/lib/data/messages/client', () => ({
  __esModule: true,
  getHistoryPage: (...args: unknown[]) => getHistoryPageMock(...args),
  remove: jest.fn(),
  send: (...args: unknown[]) => sendChatMessageMock(...args),
}));

const getExpensesByMessageIdsMock = jest.fn();
const updateExpensesMock = jest.fn();
jest.mock('@/lib/data/expenses/client', () => ({
  __esModule: true,
  getExpensesByMessageIds: (...args: unknown[]) =>
    getExpensesByMessageIdsMock(...args),
  updateExpenses: (...args: unknown[]) => updateExpensesMock(...args),
}));

import type { ExpenseRecord } from '@lib-types/expenses';
import { useChatPanel } from './use-chat-panel';

type PanelReturn = ReturnType<typeof useChatPanel>;

function buildMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'srv-1',
    household_id: null,
    user_id: 'user-1',
    content: 'groceries 20',
    status: 'processed',
    expense_count: 0,
    created_at: '2026-05-14T00:00:00.000Z',
    sender_name: 'User',
    author_kind: 'user',
    momo_source: null,
    momo_invocation_tagged: false,
    idempotency_key: null,
    ...overrides,
  };
}

function renderPanel(initialMessages: ChatMessage[] = []) {
  return renderHook(() =>
    useChatPanel({
      scope: 'personal',
      userId: 'user-1',
      householdId: null,
      initialMessages,
      isActive: true,
    }),
  );
}

async function submitDraft(result: { current: PanelReturn }, content: string) {
  act(() => {
    result.current.setDraft(content);
  });
  await act(async () => {
    const fakeEvent = {
      preventDefault: jest.fn(),
    } as unknown as React.FormEvent<HTMLFormElement>;
    // Re-read result.current after setDraft so handleSubmit captures the
    // updated draft (it's recreated each render).
    result.current.handleSubmit(fakeEvent);
    // Yield so the composer's async onSend can resolve.
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('useChatPanel — @momo send wiring', () => {
  beforeEach(() => {
    startSpy.mockClear();
    abortSpy.mockClear();
    sendChatMessageMock.mockReset();
    streamsValue = new Map();
  });

  it('does not start a stream when an untagged message is sent', async () => {
    const serverMessage = buildMessage({ content: 'groceries 20' });
    sendChatMessageMock.mockResolvedValue({ message: serverMessage });

    const { result } = renderPanel();
    await submitDraft(result, 'groceries 20');

    expect(sendChatMessageMock).toHaveBeenCalledWith({
      content: 'groceries 20',
      householdId: null,
    });
    expect(startSpy).not.toHaveBeenCalled();
  });

  it('starts a stream with the full content when the server marks the row as tagged', async () => {
    const serverMessage = buildMessage({
      id: 'srv-tagged-1',
      content: '@momo how much did I spend?',
      momo_invocation_tagged: true,
      status: 'processed',
    });
    sendChatMessageMock.mockResolvedValue({ message: serverMessage });

    const { result } = renderPanel();
    await submitDraft(result, '@momo how much did I spend?');

    expect(sendChatMessageMock).toHaveBeenCalledWith({
      content: '@momo how much did I spend?',
      householdId: null,
    });
    expect(startSpy).toHaveBeenCalledWith({
      content: '@momo how much did I spend?',
      householdId: null,
      triggeringMessageId: 'srv-tagged-1',
    });
  });

  it('does not start a stream when the send returned an errorCode', async () => {
    sendChatMessageMock.mockResolvedValue({
      errorCode: 'chat_message_send_failed',
    });

    const { result } = renderPanel();
    await submitDraft(result, '@momo hello');

    expect(startSpy).not.toHaveBeenCalled();
  });

  it('starts a stream when retrying a tagged optimistic message that previously failed', async () => {
    sendChatMessageMock.mockResolvedValueOnce({
      errorCode: 'chat_message_send_failed',
    });
    const { result } = renderPanel();
    await submitDraft(result, '@momo hi');

    const optimistic = result.current.messages.find(m =>
      m.id.startsWith('tmp-'),
    );
    expect(optimistic).toBeDefined();
    expect(optimistic?.status).toBe('failed');
    expect(startSpy).not.toHaveBeenCalled();

    const serverMessage = buildMessage({
      id: 'srv-retry-1',
      content: '@momo hi',
      momo_invocation_tagged: true,
    });
    sendChatMessageMock.mockResolvedValueOnce({ message: serverMessage });

    await act(async () => {
      if (!optimistic) throw new Error('missing optimistic');
      await result.current.onRetrySend(optimistic);
    });

    expect(startSpy).toHaveBeenCalledWith({
      content: '@momo hi',
      householdId: null,
      triggeringMessageId: 'srv-retry-1',
    });
  });

  it('filters pendingStreams when a persisted MoMo reply with matching idempotency_key is in messages', () => {
    const triggeringMessage = buildMessage({
      id: 'trigger-x',
      content: '@momo q',
      momo_invocation_tagged: true,
    });
    const persistedMomoReply = buildMessage({
      id: 'momo-reply-x',
      content: 'answer',
      author_kind: 'momo',
      momo_source: 'momo_agent',
      idempotency_key: 'momo:trigger-x',
      created_at: '2026-05-14T00:00:01.000Z',
    });

    streamsValue = new Map([
      ['trigger-x', { status: 'done', text: 'answer', error: null }],
    ]);

    const { result } = renderPanel([triggeringMessage, persistedMomoReply]);

    expect(result.current.pendingStreams.has('trigger-x')).toBe(false);
  });

  it('keeps pendingStreams when no persisted MoMo reply has landed yet', () => {
    const triggeringMessage = buildMessage({
      id: 'trigger-y',
      content: '@momo q',
      momo_invocation_tagged: true,
    });

    streamsValue = new Map([
      ['trigger-y', { status: 'streaming', text: 'work…', error: null }],
    ]);

    const { result } = renderPanel([triggeringMessage]);

    expect(result.current.pendingStreams.get('trigger-y')).toMatchObject({
      status: 'streaming',
    });
  });
});

function buildRecord(overrides: Partial<ExpenseRecord> = {}): ExpenseRecord {
  return {
    id: 'line-1',
    household_id: null,
    user_id: 'user-1',
    chat_message_id: 'srv-1',
    amount_cents: 4500,
    currency: 'USD',
    expense_date: '2026-05-14',
    merchant: null,
    category: 'uncategorized',
    note: 'thing for mom 45',
    created_at: '2026-05-14T00:00:00.000Z',
    tags: [],
    ...overrides,
  };
}

describe('useChatPanel — expense lines', () => {
  const needsCategory = buildMessage({
    id: 'srv-1',
    content: 'thing for mom 45',
    status: 'needs_category',
    expense_count: 1,
  });

  function renderWithLines() {
    return renderHook(() =>
      useChatPanel({
        scope: 'personal',
        userId: 'user-1',
        householdId: null,
        initialMessages: [needsCategory],
        isActive: true,
        initialLines: { 'srv-1': [buildRecord()] },
      }),
    );
  }

  beforeEach(() => {
    sendChatMessageMock.mockReset();
    getExpensesByMessageIdsMock.mockReset();
    getExpensesByMessageIdsMock.mockResolvedValue({ expensesByMessageId: {} });
    updateExpensesMock.mockReset();
  });

  it('shows the lines that come back with your own send', async () => {
    sendChatMessageMock.mockResolvedValue({
      message: buildMessage({ id: 'srv-2', expense_count: 1 }),
      expenses: [
        buildRecord({
          id: 'line-2',
          chat_message_id: 'srv-2',
          category: 'groceries',
          note: 'groceries 20',
          amount_cents: 2000,
        }),
      ],
    });

    const { result } = renderPanel();
    await submitDraft(result, 'groceries 20');

    const [line] = result.current.linesByMessageId.get('srv-2') ?? [];
    expect(line).toMatchObject({
      descriptor: 'Groceries',
      category: 'groceries',
    });
  });

  it('files a picked category at once and saves just that line', async () => {
    updateExpensesMock.mockResolvedValue({ updatedIds: ['line-1'] });
    // After saving, the panel reloads the line; the server now has the pick.
    getExpensesByMessageIdsMock.mockResolvedValue({
      expensesByMessageId: { 'srv-1': [buildRecord({ category: 'gifts' })] },
    });
    const { result } = renderWithLines();

    await act(async () => {
      await result.current.onPickCategory(needsCategory, 'line-1', 'gifts');
    });

    expect(updateExpensesMock).toHaveBeenCalledWith({
      updates: [
        {
          id: 'line-1',
          amount: '45',
          expense_date: '2026-05-14',
          category: 'gifts',
          merchant: null,
          currency: 'USD',
        },
      ],
      messageId: 'srv-1',
    });
    expect(result.current.linesByMessageId.get('srv-1')?.[0].category).toBe(
      'gifts',
    );
    expect(result.current.messages[0].status).toBe('processed');
    expect(result.current.pickErrors['srv-1']).toBeUndefined();
  });

  it('undoes the pick when saving fails', async () => {
    updateExpensesMock.mockResolvedValue({
      errorCode: 'expense_update_failed',
    });
    const warn = jest.spyOn(console, 'warn').mockImplementation();
    const { result } = renderWithLines();

    await act(async () => {
      await result.current.onPickCategory(needsCategory, 'line-1', 'gifts');
    });

    expect(
      result.current.linesByMessageId.get('srv-1')?.[0].category,
    ).toBeNull();
    expect(result.current.messages[0].status).toBe('needs_category');
    expect(result.current.pickErrors['srv-1']).toBe(true);
    warn.mockRestore();
  });

  it('shows older tickets with the lines that come with their page', async () => {
    // A full first page, so there is more history to load.
    const firstPage = Array.from({ length: 30 }, (_, index) =>
      buildMessage({
        id: `srv-new-${String(index).padStart(2, '0')}`,
        created_at: `2026-05-14T00:${String(index).padStart(2, '0')}:00.000Z`,
      }),
    );
    const older = buildMessage({
      id: 'srv-old',
      content: 'thing for mom 45',
      expense_count: 1,
      created_at: '2026-05-13T00:00:00.000Z',
    });
    getHistoryPageMock.mockResolvedValue({
      messages: [older],
      expensesByMessageId: {
        'srv-old': [buildRecord({ chat_message_id: 'srv-old' })],
      },
    });
    const { result } = renderPanel(firstPage);

    await act(async () => {
      await result.current.loadOlder();
    });

    expect(result.current.messages[0].id).toBe('srv-old');
    expect(result.current.linesByMessageId.get('srv-old')).toHaveLength(1);
    expect(getExpensesByMessageIdsMock).not.toHaveBeenCalled();
  });
});
