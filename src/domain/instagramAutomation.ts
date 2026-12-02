const MAX_COMMENT_REPLIES = 10;

export const resolveInstagramCommentReplies = (
  replies: string[],
  pendingReply: string,
): string[] => Array.from(new Set(
  [...replies, pendingReply]
    .map((reply) => reply.trim())
    .filter(Boolean),
)).slice(0, MAX_COMMENT_REPLIES);

export const hasInstagramCommentReply = (
  replies: string[],
  pendingReply: string,
): boolean => resolveInstagramCommentReplies(replies, pendingReply).length > 0;
