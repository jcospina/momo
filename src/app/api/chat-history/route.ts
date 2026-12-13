import { createSupabaseServerClient } from '@lib-supabase/server';
import type { ChatMessage } from '@lib-types/chat';
import type { ExpenseRecord } from '@lib-types/expenses';
import { NextResponse } from 'next/server';
import { getExpensesByMessageIds } from '@/lib/data/expenses/server';
import { getHistory } from '@/lib/data/messages/server';

type HistoryRequest = {
  household_id?: string | null;
  before_created_at?: string | null;
  before_id?: string | null;
  limit?: number;
};

const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

/**
 * The page's tickets come with their lines, so older messages render filled
 * in instead of waiting on a second request. A failed read returns no lines
 * and the client loads them itself.
 */
async function loadExpenseLines(
  messages: ChatMessage[],
): Promise<Record<string, ExpenseRecord[]>> {
  const ids = messages
    .filter(message => message.author_kind === 'user')
    .filter(message => message.expense_count > 0)
    .map(message => message.id);
  if (ids.length === 0) {
    return {};
  }
  const { expensesByMessageId, errorCode } = await getExpensesByMessageIds({
    messageIds: ids,
  });
  return errorCode ? {} : expensesByMessageId;
}

export async function POST(request: Request) {
  const payload = (await request.json()) as HistoryRequest;
  const householdId = payload?.household_id?.trim?.() ?? null;
  const cursorCreatedAt = payload?.before_created_at ?? null;
  const cursorId = payload?.before_id ?? null;
  const limitInput = Number.isFinite(payload?.limit)
    ? Number(payload.limit)
    : DEFAULT_LIMIT;
  const limit = Math.min(Math.max(limitInput, 1), MAX_LIMIT);

  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const messages = await getHistory({
    householdId,
    userId: user.id,
    limit,
    cursor:
      cursorCreatedAt && cursorId
        ? { created_at: cursorCreatedAt, id: cursorId }
        : null,
    options: { supabase },
  });

  const expensesByMessageId = await loadExpenseLines(messages);

  return NextResponse.json(
    { messages, expensesByMessageId },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}
