import type {
  ChatCursor,
  ChatMessage,
  DeleteChatMessageResult,
  SendChatMessageResult,
  SendMomoMessageResult,
} from '@lib-types/chat';
import type { ExpenseRecord } from '@lib-types/expenses';
import type { RealtimeClient, SupabaseClient } from '@supabase/supabase-js';

export type MessageQueryOptions = {
  supabase?: SupabaseClient;
};

export type MessageListInput = {
  householdId?: string | null;
  userId?: string;
  limit?: number;
  options?: MessageQueryOptions;
};

export type MessageHistoryInput = {
  householdId?: string | null;
  userId?: string;
  cursor?: ChatCursor | null;
  limit?: number;
  options?: MessageQueryOptions;
};

export type MessageSinceInput = {
  householdId?: string | null;
  userId?: string;
  cursor?: ChatCursor | null;
  limit?: number;
  options?: MessageQueryOptions;
};

export type SendInput = {
  content: string;
  householdId?: string | null;
};

export type SendMomoInput = {
  content: string;
  householdId: string | null;
  userId: string;
  triggeringMessageId: string;
};

export type StreamMomoInput = {
  content: string;
  householdId: string | null;
  triggeringMessageId: string;
  signal?: AbortSignal;
};

export type RemoveInput = {
  messageId: string;
};

export type MessageRealtimePayload = {
  type: 'INSERT' | 'UPDATE' | 'DELETE';
  message: ChatMessage;
};

export type MessageRealtimeHandler = (payload: MessageRealtimePayload) => void;

/**
 * Anything that opens realtime channels: the browser's realtime-js client,
 * or a full supabase-js client.
 */
export type RealtimeChannelSource = Pick<RealtimeClient, 'channel'>;

export type PersonalSubscribeInput = {
  scope: 'personal';
  userId: string;
  client: RealtimeChannelSource;
  onChange: MessageRealtimeHandler;
  onStatus?: (status: string) => void;
};

export type HouseholdSubscribeInput = {
  scope: 'household';
  householdId: string;
  client: RealtimeChannelSource;
  onChange: MessageRealtimeHandler;
  onStatus?: (status: string) => void;
};

export type SubscribeInput = PersonalSubscribeInput | HouseholdSubscribeInput;

export type GetList = (input: MessageListInput) => Promise<ChatMessage[]>;

export type GetHistory = (input: MessageHistoryInput) => Promise<ChatMessage[]>;

/** One page of older messages with their expense lines. */
export type HistoryPage = {
  messages: ChatMessage[];
  /**
   * Lines keyed by message id, for the page's messages that have expenses.
   * Empty when the lines could not be read; callers load them on their own.
   */
  expensesByMessageId: Record<string, ExpenseRecord[]>;
};

export type GetHistoryPage = (
  input: MessageHistoryInput,
) => Promise<HistoryPage>;

export type GetSince = (input: MessageSinceInput) => Promise<ChatMessage[]>;

export type Send = (input: SendInput) => Promise<SendChatMessageResult>;

export type SendMomo = (input: SendMomoInput) => Promise<SendMomoMessageResult>;

export type StreamMomo = (input: StreamMomoInput) => AsyncIterable<string>;

export type Remove = (input: RemoveInput) => Promise<DeleteChatMessageResult>;

export type Subscribe = (
  input: SubscribeInput,
) => ReturnType<RealtimeClient['channel']>;
