export const shouldRecordPublicAnalyticsEvent = (
  ownerUid: string,
  requesterUid: string | null | undefined,
) => requesterUid !== ownerUid;
