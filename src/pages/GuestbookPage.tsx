import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Crown,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  MessageSquare,
  Pencil,
  Reply,
  Send,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import clsx from 'clsx';
import { useStore, type UserProfile } from '../store/useStore';
import { confirmInPage } from '../utils/confirmInPage';
import { resolveUserByUsername } from '../services/userService';
import {
  addGuestbookEntry,
  addGuestbookReply,
  claimLegacyGuestbookReply,
  deleteGuestbookEntry,
  deleteGuestbookEntryWithPassword,
  deleteGuestbookReply,
  deleteGuestbookReplyWithPassword,
  fetchNextGuestbookPage,
  fetchNextGuestbookRepliesPage,
  setGuestbookEntryHidden,
  guestbookSubmissionErrorMessage,
  subscribeToGuestbookPage,
  subscribeToGuestbookRepliesPage,
  updateGuestbookEntryAsUser,
  updateGuestbookEntryWithPassword,
  updateGuestbookReplyAsUser,
  updateGuestbookReplyWithPassword,
  type GuestbookEntry,
  type GuestbookPageCursor,
  type GuestbookReply,
} from '../services/guestbookService';
import { normalizeUsername } from '../domain/profileData';
import { mergeGuestbookItems } from '../domain/guestbookPagination';
import { useModalFocusTrap } from '../hooks/useModalFocusTrap';

const newestFirst = <T extends { id: string; createdAt: { seconds?: number } | null }>(a: T, b: T) =>
  (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0) || b.id.localeCompare(a.id);

const GuestbookPage = () => {
  const { username } = useParams<{ username: string }>();
  const navigate = useNavigate();
  const currentUser = useStore((state) => state.user);
  const cleanUsername = normalizeUsername(username || '');

  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [targetOwnerUid, setTargetOwnerUid] = useState('');
  const [entries, setEntries] = useState<GuestbookEntry[]>([]);
  const [replies, setReplies] = useState<GuestbookReply[]>([]);
  const [entriesLoading, setEntriesLoading] = useState(true);
  const [repliesLoading, setRepliesLoading] = useState(true);
  const [entriesError, setEntriesError] = useState(false);
  const [repliesError, setRepliesError] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMoreEntries, setHasMoreEntries] = useState(false);
  const [hasMoreReplies, setHasMoreReplies] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [composerOpen, setComposerOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<GuestbookEntry | null>(null);
  const [authorName, setAuthorName] = useState('');
  const [content, setContent] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [isSecret, setIsSecret] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submittedSuccess, setSubmittedSuccess] = useState(false);
  const [busyEntryId, setBusyEntryId] = useState<string | null>(null);
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [replyAuthorName, setReplyAuthorName] = useState('');
  const [replyContent, setReplyContent] = useState('');
  const [replyEditPassword, setReplyEditPassword] = useState('');
  const [editingReply, setEditingReply] = useState<GuestbookReply | null>(null);
  const [submittingReplyId, setSubmittingReplyId] = useState<string | null>(null);
  const [busyReplyId, setBusyReplyId] = useState<string | null>(null);
  const composerDialogRef = useRef<HTMLDivElement>(null);
  const entriesCursorRef = useRef<GuestbookPageCursor | null>(null);
  const repliesCursorRef = useRef<GuestbookPageCursor | null>(null);
  const entriesExtendedRef = useRef(false);
  const repliesExtendedRef = useRef(false);

  const isProfileOwner = Boolean(currentUser && targetOwnerUid && currentUser.uid === targetOwnerUid);
  const signedInName = (isProfileOwner ? profile?.name?.trim() : '')
    || currentUser?.displayName?.trim()
    || currentUser?.email?.split('@')[0]
    || '로그인 사용자';
  const visibleEntries = useMemo(
    () => entries.filter((entry) => !entry.isHidden || isProfileOwner),
    [entries, isProfileOwner],
  );

  useEffect(() => {
    const fetchProfile = async () => {
      try {
        if (!cleanUsername) return;
        const resolvedUser = await resolveUserByUsername(cleanUsername);
        if (resolvedUser) {
          setTargetOwnerUid(resolvedUser.uid);
          setProfile(resolvedUser.data.profile || { name: cleanUsername, username: cleanUsername, bio: '', avatarUrl: '' });
        } else {
          setProfile({ name: cleanUsername, username: cleanUsername, bio: '', avatarUrl: '' });
        }
      } catch (error) {
        console.error('Error fetching guestbook profile:', error);
        setProfile({ name: cleanUsername, username: cleanUsername, bio: '', avatarUrl: '' });
      } finally {
        setLoading(false);
      }
    };
    void fetchProfile();
  }, [cleanUsername]);

  useEffect(() => {
    if (!cleanUsername) return;
    setEntries([]);
    setEntriesLoading(true);
    setEntriesError(false);
    setHasMoreEntries(false);
    entriesCursorRef.current = null;
    entriesExtendedRef.current = false;
    return subscribeToGuestbookPage(cleanUsername, (page) => {
      if (!entriesExtendedRef.current) {
        entriesCursorRef.current = page.cursor;
        setHasMoreEntries(page.hasMore);
      }
      setEntries((current) => mergeGuestbookItems(current, page.items).sort(newestFirst));
      setEntriesLoading(false);
    }, (error) => {
      console.warn('Guestbook listener error:', error);
      setEntriesLoading(false);
      setEntriesError(true);
    });
  }, [cleanUsername, retryAttempt]);

  useEffect(() => {
    if (!cleanUsername) return;
    setReplies([]);
    setRepliesLoading(true);
    setRepliesError(false);
    setHasMoreReplies(false);
    repliesCursorRef.current = null;
    repliesExtendedRef.current = false;
    return subscribeToGuestbookRepliesPage(cleanUsername, (page) => {
      if (!repliesExtendedRef.current) {
        repliesCursorRef.current = page.cursor;
        setHasMoreReplies(page.hasMore);
      }
      setReplies((current) => mergeGuestbookItems(current, page.items).sort(newestFirst));
      setRepliesLoading(false);
    }, (error) => {
      console.warn('Guestbook reply listener error:', error);
      setRepliesLoading(false);
      setRepliesError(true);
    });
  }, [cleanUsername, retryAttempt]);

  useEffect(() => {
    if (!isProfileOwner || !currentUser || !profile?.name) return;
    const legacyOwnerReplies = replies.filter(
      (reply) => !reply.authorUid && reply.authorName.trim() === profile.name.trim(),
    );
    if (legacyOwnerReplies.length === 0) return;
    void Promise.all(legacyOwnerReplies.map((reply) => claimLegacyGuestbookReply(
      reply.id,
      currentUser.uid,
      profile.avatarUrl || currentUser.photoURL || null,
    ))).catch((error) => console.warn('Unable to connect legacy owner replies:', error));
  }, [currentUser, isProfileOwner, profile?.avatarUrl, profile?.name, replies]);

  const closeComposer = () => {
    setComposerOpen(false);
    setEditingEntry(null);
    setAuthorName('');
    setContent('');
    setEditPassword('');
    setIsSecret(false);
  };

  useModalFocusTrap(composerOpen, composerDialogRef, closeComposer);

  const openNewComposer = () => {
    setEditingEntry(null);
    setAuthorName('');
    setContent('');
    setEditPassword('');
    setIsSecret(false);
    setComposerOpen(true);
  };

  const openEditComposer = (entry: GuestbookEntry) => {
    setEditingEntry(entry);
    setAuthorName(entry.authorName);
    setContent(entry.content);
    setEditPassword('');
    setIsSecret(entry.isSecret);
    setComposerOpen(true);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmedContent = content.trim();
    if (!trimmedContent) return;
    if (!currentUser && !editingEntry && editPassword.length < 4) {
      alert('편집에 사용할 비밀번호를 4자 이상 입력해주세요.');
      return;
    }

    const nameToUse = currentUser
      ? signedInName
      : editingEntry?.authorName === '익명'
        ? '익명'
        : (authorName.trim() || '익명');
    setSubmitting(true);
    try {
      if (editingEntry) {
        const changes = { authorName: nameToUse, content: trimmedContent, isSecret };
        if (currentUser) {
          await updateGuestbookEntryAsUser(editingEntry.id, changes);
        } else {
          if (!editPassword) {
            alert('작성할 때 설정한 비밀번호를 입력해주세요.');
            return;
          }
          await updateGuestbookEntryWithPassword(editingEntry.id, cleanUsername, editPassword, changes);
        }
        setEntries((current) => current.map((entry) => entry.id === editingEntry.id
          ? { ...entry, ...changes }
          : entry));
      } else {
        await addGuestbookEntry({
          targetUsername: cleanUsername,
          targetOwnerUid,
          authorName: nameToUse,
          authorUid: currentUser?.uid || null,
          content: trimmedContent,
          isSecret,
          likes: 0,
        }, currentUser ? undefined : editPassword);
      }
      closeComposer();
      setSubmittedSuccess(true);
      window.setTimeout(() => setSubmittedSuccess(false), 2500);
    } catch (error) {
      console.error('Failed to save guestbook:', error);
      alert(editingEntry
        ? '비밀번호가 맞지 않거나 편집 권한이 없습니다.'
        : guestbookSubmissionErrorMessage(error, '방명록 등록 중 오류가 발생했습니다.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleHidden = async (entry: GuestbookEntry) => {
    setBusyEntryId(entry.id);
    try {
      await setGuestbookEntryHidden(entry.id, !entry.isHidden);
      setEntries((current) => current.map((item) => item.id === entry.id
        ? { ...item, isHidden: !entry.isHidden }
        : item));
    } catch (error) {
      console.error('Failed to hide guestbook entry:', error);
      alert('숨김 상태를 변경하지 못했습니다.');
    } finally {
      setBusyEntryId(null);
    }
  };

  const handleDeleteOwnEntry = async () => {
    if (!editingEntry) return;
    if (!currentUser && !editPassword) {
      alert('작성할 때 설정한 비밀번호를 입력해주세요.');
      return;
    }
    if (!await confirmInPage('작성한 방명록과 답글을 모두 삭제할까요?', { confirmLabel: '방명록 삭제' })) return;
    const replyIds = replies.filter((reply) => reply.entryId === editingEntry.id).map((reply) => reply.id);
    setSubmitting(true);
    try {
      if (currentUser) {
        await deleteGuestbookEntry(editingEntry.id, replyIds);
      } else {
        await deleteGuestbookEntryWithPassword(editingEntry.id, cleanUsername, editPassword, replyIds);
      }
      setEntries((current) => current.filter((entry) => entry.id !== editingEntry.id));
      setReplies((current) => current.filter((reply) => reply.entryId !== editingEntry.id));
      closeComposer();
    } catch (error) {
      console.error('Failed to delete own guestbook entry:', error);
      alert('비밀번호가 맞지 않거나 삭제 권한이 없습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (entry: GuestbookEntry) => {
    if (!await confirmInPage('이 방명록과 답글을 모두 삭제할까요? 삭제 후 복구할 수 없습니다.', { confirmLabel: '영구 삭제' })) return;
    setBusyEntryId(entry.id);
    try {
      await deleteGuestbookEntry(entry.id, replies.filter((reply) => reply.entryId === entry.id).map((reply) => reply.id));
      setEntries((current) => current.filter((item) => item.id !== entry.id));
      setReplies((current) => current.filter((reply) => reply.entryId !== entry.id));
    } catch (error) {
      console.error('Failed to delete guestbook entry:', error);
      alert('방명록을 삭제하지 못했습니다.');
    } finally {
      setBusyEntryId(null);
    }
  };

  const handleReplySubmit = async (event: React.FormEvent, entryId: string) => {
    event.preventDefault();
    const trimmedContent = replyContent.trim();
    if (!trimmedContent) return;
    if (!currentUser && !editingReply && replyEditPassword.length < 4) {
      alert('답글 편집에 사용할 비밀번호를 4자 이상 입력해주세요.');
      return;
    }
    const replyName = currentUser
      ? signedInName
      : editingReply?.authorName === '익명'
        ? '익명'
        : (replyAuthorName.trim() || '익명');
    setSubmittingReplyId(entryId);
    try {
      if (editingReply) {
        if (currentUser) {
          await updateGuestbookReplyAsUser(editingReply.id, replyName, trimmedContent);
        } else {
          if (!replyEditPassword) {
            alert('답글 작성 시 설정한 비밀번호를 입력해주세요.');
            return;
          }
          await updateGuestbookReplyWithPassword(editingReply.id, cleanUsername, replyEditPassword, replyName, trimmedContent);
        }
        setReplies((current) => current.map((reply) => reply.id === editingReply.id
          ? { ...reply, authorName: replyName, content: trimmedContent }
          : reply));
      } else {
        await addGuestbookReply({
          entryId,
          targetUsername: cleanUsername,
          authorUid: currentUser?.uid || null,
          authorPhotoUrl: isProfileOwner ? (profile?.avatarUrl || null) : (currentUser?.photoURL || null),
          authorName: replyName,
          content: trimmedContent,
        }, currentUser ? undefined : replyEditPassword);
      }
      setReplyingToId(null);
      setEditingReply(null);
      setReplyAuthorName('');
      setReplyContent('');
      setReplyEditPassword('');
    } catch (error) {
      console.error('Failed to submit guestbook reply:', error);
      alert(editingReply
        ? '비밀번호가 맞지 않거나 답글 편집 권한이 없습니다.'
        : guestbookSubmissionErrorMessage(error, '답글 등록 중 오류가 발생했습니다.'));
    } finally {
      setSubmittingReplyId(null);
    }
  };

  const handleDeleteReply = async (reply: GuestbookReply) => {
    if (!await confirmInPage('이 답글을 삭제할까요?', { confirmLabel: '답글 삭제' })) return;
    setBusyReplyId(reply.id);
    try {
      await deleteGuestbookReply(reply.id);
      setReplies((current) => current.filter((item) => item.id !== reply.id));
    } catch (error) {
      console.error('Failed to delete guestbook reply:', error);
      alert('답글을 삭제하지 못했습니다.');
    } finally {
      setBusyReplyId(null);
    }
  };

  const handleDeleteOwnReply = async (entryId: string) => {
    if (!editingReply) return;
    if (!currentUser && !replyEditPassword) {
      alert('답글 작성 시 설정한 비밀번호를 입력해주세요.');
      return;
    }
    if (!await confirmInPage('작성한 답글을 삭제할까요?', { confirmLabel: '답글 삭제' })) return;
    setSubmittingReplyId(entryId);
    try {
      if (currentUser) {
        await deleteGuestbookReply(editingReply.id);
      } else {
        await deleteGuestbookReplyWithPassword(editingReply.id, cleanUsername, replyEditPassword);
      }
      setReplies((current) => current.filter((reply) => reply.id !== editingReply.id));
      setReplyingToId(null);
      setEditingReply(null);
      setReplyAuthorName('');
      setReplyContent('');
      setReplyEditPassword('');
    } catch (error) {
      console.error('Failed to delete own guestbook reply:', error);
      alert('비밀번호가 맞지 않거나 삭제 권한이 없습니다.');
    } finally {
      setSubmittingReplyId(null);
    }
  };

  const handleLoadMore = async () => {
    if (loadingMore) return;
    setLoadingMore(true);
    setEntriesError(false);
    setRepliesError(false);
    try {
      const [entryPage, replyPage] = await Promise.all([
        hasMoreEntries && entriesCursorRef.current
          ? fetchNextGuestbookPage(cleanUsername, entriesCursorRef.current)
          : null,
        hasMoreReplies && repliesCursorRef.current
          ? fetchNextGuestbookRepliesPage(cleanUsername, repliesCursorRef.current)
          : null,
      ]);
      if (entryPage) {
        entriesExtendedRef.current = true;
        entriesCursorRef.current = entryPage.cursor;
        setEntries((current) => mergeGuestbookItems(current, entryPage.items).sort(newestFirst));
        setHasMoreEntries(entryPage.hasMore);
      }
      if (replyPage) {
        repliesExtendedRef.current = true;
        repliesCursorRef.current = replyPage.cursor;
        setReplies((current) => mergeGuestbookItems(current, replyPage.items).sort(newestFirst));
        setHasMoreReplies(replyPage.hasMore);
      }
    } catch (error) {
      console.warn('Unable to load more guestbook items:', error);
      setEntriesError(true);
      setRepliesError(true);
    } finally {
      setLoadingMore(false);
    }
  };

  if (loading) {
    return null;
  }

  return (
    <div className="min-h-screen select-none bg-[#F3F4F6] px-4 py-6 font-sans sm:py-12">
      <div className="mx-auto max-w-xl space-y-6">
        <button onClick={() => navigate(`/${cleanUsername}`)} className="flex cursor-pointer items-center gap-2 rounded-full border border-gray-200 bg-white px-4 py-2 text-xs font-bold text-gray-700 shadow-sm transition hover:bg-gray-100">
          <ArrowLeft className="h-4 w-4" />
          <span>{profile?.name || cleanUsername} 프로필로 돌아가기</span>
        </button>

        <section className="space-y-4 rounded-3xl border border-gray-200 bg-white p-6 text-center shadow-sm sm:p-8">
          <div className="mx-auto flex h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-white ring-4 ring-[#ffcf4a]">
            {profile?.avatarUrl ? <img src={profile.avatarUrl} alt={cleanUsername} className="h-full w-full object-cover" /> : <User className="h-10 w-10 text-gray-400" />}
          </div>
          <div>
            <h1 className="flex items-center justify-center gap-2 text-2xl font-black tracking-tight text-gray-900">
              <span>{profile?.name || cleanUsername} 님의 방명록</span><Sparkles className="h-5 w-5 fill-amber-400 text-amber-500" />
            </h1>
            <p className="mt-1 text-xs font-medium text-gray-500">응원 메시지나 자유로운 댓글을 남겨보세요!</p>
          </div>
          <button type="button" onClick={openNewComposer} className="mx-auto flex cursor-pointer items-center gap-2 rounded-full border-2 border-[#171714] bg-[#171714] px-6 py-3 text-xs font-extrabold text-white shadow-[3px_3px_0_#ff5f35] transition hover:-translate-y-0.5">
            <MessageSquare className="h-4 w-4" /> 방명록 작성
          </button>
        </section>

        {submittedSuccess && (
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-800">
            <CheckCircle2 className="h-4 w-4" /> 변경사항이 반영되었습니다.
          </div>
        )}

        <section className="space-y-4">
          <div className="flex items-center justify-between px-2">
            <h2 className="text-xs font-black tracking-wide text-gray-700">불러온 방명록 ({visibleEntries.length})</h2>
            {isProfileOwner && <span className="flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-bold text-amber-700"><Crown className="h-3 w-3" /> 주인장 관리 모드</span>}
          </div>

          {(entriesError || repliesError) && (
            <div role="alert" className="space-y-3 rounded-3xl border border-red-200 bg-white p-6 text-center">
              <p className="text-xs font-bold text-red-700">방명록을 불러오지 못했습니다. 잠시 후 다시 시도해주세요.</p>
              <button type="button" onClick={() => setRetryAttempt((attempt) => attempt + 1)} className="min-h-11 rounded-full bg-[#171714] px-5 py-2 text-xs font-extrabold text-white transition hover:bg-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff5f35]">
                다시 시도
              </button>
            </div>
          )}

          {entriesLoading ? (
            <div aria-live="polite" className="rounded-3xl border border-gray-200 bg-white p-10 text-center text-xs font-bold text-gray-500">
              방명록을 불러오는 중입니다…
            </div>
          ) : !entriesError && visibleEntries.length === 0 ? (
            <div className="space-y-2 rounded-3xl border border-gray-200 bg-white p-10 text-center text-gray-400">
              <MessageSquare className="mx-auto h-8 w-8 text-gray-300" />
              <p className="text-xs font-bold">아직 작성된 방명록이 없습니다.</p>
            </div>
          ) : visibleEntries.map((entry) => {
            const entryReplies = replies
              .filter((reply) => reply.entryId === entry.id)
              .sort((a, b) => -newestFirst(a, b));
            const entryIsOwner = Boolean(entry.authorUid && entry.authorUid === targetOwnerUid);
            const canAccountEdit = Boolean(currentUser && entry.authorUid === currentUser.uid);
            const canPasswordEdit = !currentUser && entry.hasEditPassword;
            return (
              <article key={entry.id} className={clsx('space-y-3 rounded-3xl border bg-white p-5 shadow-sm transition hover:border-[#ff5f35]', entry.isHidden ? 'border-dashed border-amber-300 opacity-75' : 'border-gray-200')}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2">
                    <div className={clsx('flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-bold', entryIsOwner ? 'bg-amber-50 ring-2 ring-amber-300' : 'bg-[#ffcf4a] text-[#171714]')}>
                      {entryIsOwner && profile?.avatarUrl ? <img src={profile.avatarUrl} alt="주인장" className="h-full w-full object-cover" /> : entry.authorName.charAt(0)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-extrabold text-gray-900">{entry.authorName}</span>
                        {entryIsOwner && <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[9px] font-black text-amber-700"><Crown className="h-3 w-3 fill-amber-400" /> 주인장</span>}
                        {entry.isSecret && <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-[9px] font-bold text-gray-600"><Lock className="h-3 w-3" /> 비밀글</span>}
                        {entry.isHidden && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[9px] font-bold text-amber-700">숨김</span>}
                      </div>
                      <span className="text-[9px] font-medium text-gray-400">{entry.createdAt?.seconds ? new Date(entry.createdAt.seconds * 1000).toLocaleDateString() : '방금 전'}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {(canAccountEdit || canPasswordEdit) && <button type="button" onClick={() => openEditComposer(entry)} title="편집" className="cursor-pointer rounded-full p-2 text-gray-400 transition hover:bg-[#f4f1e8] hover:text-[#ff5f35]"><Pencil className="h-3.5 w-3.5" /></button>}
                    {isProfileOwner && <button type="button" disabled={busyEntryId === entry.id} onClick={() => void handleToggleHidden(entry)} title={entry.isHidden ? '숨김 해제' : '숨기기'} className="cursor-pointer rounded-full p-2 text-gray-400 transition hover:bg-amber-50 hover:text-amber-700">{entry.isHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}</button>}
                    {isProfileOwner && <button type="button" disabled={busyEntryId === entry.id} onClick={() => void handleDelete(entry)} title="삭제" className="cursor-pointer rounded-full p-2 text-gray-400 transition hover:bg-red-50 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>}
                  </div>
                </div>

                <p className="whitespace-pre-wrap pl-10 text-xs font-medium leading-relaxed text-gray-800">{entry.content}</p>

                {entryReplies.length > 0 && <div className="ml-10 space-y-2 border-l-2 border-[#ffcf4a] pl-3">{entryReplies.map((reply) => (
                  <div key={reply.id} className="rounded-2xl bg-gray-50 px-3.5 py-3">
                    <div className="flex items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-2"><div className={clsx('flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full text-[9px] font-black', reply.authorUid === targetOwnerUid ? 'bg-amber-50 ring-1 ring-amber-300' : 'bg-[#ffcf4a] text-[#171714]')}>{reply.authorPhotoUrl ? <img src={reply.authorPhotoUrl} alt={reply.authorName} className="h-full w-full object-cover" /> : reply.authorName.charAt(0)}</div><span className="truncate text-[11px] font-extrabold text-gray-800">{reply.authorName}</span>{reply.authorUid === targetOwnerUid && <Crown className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-600" aria-label="주인장" />}</div><div className="flex shrink-0 items-center gap-1"><span className="text-[9px] text-gray-400">{reply.createdAt?.seconds ? new Date(reply.createdAt.seconds * 1000).toLocaleDateString() : '방금 전'}</span>{((currentUser && reply.authorUid === currentUser.uid) || (!currentUser && reply.hasEditPassword)) && <button type="button" onClick={() => { setEditingReply(reply); setReplyingToId(entry.id); setReplyAuthorName(reply.authorName); setReplyContent(reply.content); setReplyEditPassword(''); }} title="답글 편집" className="cursor-pointer rounded-full p-1.5 text-gray-400 transition hover:bg-[#f4f1e8] hover:text-[#ff5f35]"><Pencil className="h-3 w-3" /></button>}{isProfileOwner && <button type="button" disabled={busyReplyId === reply.id} onClick={() => void handleDeleteReply(reply)} title="답글 삭제" className="cursor-pointer rounded-full p-1.5 text-gray-400 transition hover:bg-red-50 hover:text-red-600"><Trash2 className="h-3 w-3" /></button>}</div></div>
                    <p className="mt-1.5 whitespace-pre-wrap pl-8 text-[11px] font-medium text-gray-700">{reply.content}</p>
                  </div>
                ))}</div>}

                <div className="flex justify-end"><button type="button" onClick={() => { setReplyingToId(replyingToId === entry.id ? null : entry.id); setEditingReply(null); setReplyAuthorName(''); setReplyContent(''); setReplyEditPassword(''); }} className="flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] font-bold text-gray-500 transition hover:bg-[#f4f1e8] hover:text-[#ff5f35]">{replyingToId === entry.id ? <X className="h-3.5 w-3.5" /> : <Reply className="h-3.5 w-3.5" />} {replyingToId === entry.id ? '취소' : `답글${entryReplies.length ? ` ${entryReplies.length}` : ''}`}</button></div>

                {replyingToId === entry.id && <form onSubmit={(event) => handleReplySubmit(event, entry.id)} className="ml-10 space-y-2 rounded-2xl border border-[#171714]/15 bg-[#f4f1e8] p-3">
                  <p className="text-[10px] font-bold text-[#ff5f35]">{editingReply ? '답글 편집' : currentUser ? `${signedInName}(으)로 답글 작성` : '답글 작성'}</p>
                  {!currentUser && editingReply?.authorName === '익명' ? <div className="rounded-xl border border-gray-200 bg-gray-100 px-3 py-2.5 text-[11px] font-bold text-gray-500">작성자: 익명 · 이름은 변경할 수 없습니다.</div> : !currentUser && <input type="text" value={replyAuthorName} onChange={(event) => setReplyAuthorName(event.target.value)} placeholder="미입력 시 익명" maxLength={50} className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-base font-semibold outline-none focus:border-[#ff5f35]" />}
                  <textarea value={replyContent} onChange={(event) => setReplyContent(event.target.value)} placeholder="답글을 입력해주세요" maxLength={1000} rows={2} className="w-full resize-none rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-base font-semibold outline-none focus:border-[#ff5f35]" />
                  {!currentUser && <div className="relative"><KeyRound className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" /><input type="password" value={replyEditPassword} onChange={(event) => setReplyEditPassword(event.target.value)} placeholder={editingReply ? '작성할 때 설정한 비밀번호' : '편집 비밀번호 4자 이상'} minLength={editingReply ? undefined : 4} required className="w-full rounded-xl border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-base font-semibold outline-none focus:border-[#ff5f35]" /></div>}
                  <div className="flex items-center justify-between">{editingReply ? <button type="button" disabled={submittingReplyId === entry.id} onClick={() => void handleDeleteOwnReply(entry.id)} className="flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-2 text-[11px] font-extrabold text-red-600 transition hover:bg-red-50"><Trash2 className="h-3 w-3" />삭제</button> : <span />}<button type="submit" disabled={!replyContent.trim() || submittingReplyId === entry.id} className={clsx('flex items-center gap-1.5 rounded-full px-4 py-2 text-[11px] font-extrabold transition', replyContent.trim() ? 'cursor-pointer bg-[#171714] text-white hover:bg-black' : 'cursor-not-allowed bg-gray-200 text-gray-400')}><Send className="h-3 w-3" />{editingReply ? '변경 저장' : '답글 등록'}</button></div>
                </form>}
              </article>
            );
          })}

          {!entriesLoading && repliesLoading && visibleEntries.length > 0 && (
            <p aria-live="polite" className="text-center text-xs font-bold text-gray-500">답글을 불러오는 중입니다…</p>
          )}

          {!entriesLoading && !repliesLoading && !entriesError && !repliesError && (hasMoreEntries || hasMoreReplies) && (
            <button type="button" disabled={loadingMore} onClick={() => void handleLoadMore()} className="mx-auto flex min-h-11 min-w-28 items-center justify-center rounded-full border-2 border-[#171714] bg-white px-6 py-2.5 text-xs font-extrabold text-[#171714] transition hover:bg-[#ffcf4a] disabled:cursor-wait disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff5f35]">
              {loadingMore ? '불러오는 중…' : '더 보기'}
            </button>
          )}

          {!entriesLoading && !repliesLoading && visibleEntries.length > 0 && !hasMoreEntries && !hasMoreReplies && !entriesError && !repliesError && (
            <p className="text-center text-[11px] font-bold text-gray-400">모든 방명록과 답글을 불러왔습니다.</p>
          )}
        </section>
      </div>

      {composerOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 sm:items-center sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !submitting) closeComposer(); }}>
          <div ref={composerDialogRef} role="dialog" aria-modal="true" aria-label={editingEntry ? '방명록 편집' : '방명록 작성'} tabIndex={-1} className="w-full max-w-lg rounded-t-3xl bg-white p-6 shadow-2xl sm:rounded-3xl">
            <div className="mb-5 flex items-center justify-between">
              <div><h2 className="text-lg font-black text-gray-900">{editingEntry ? '방명록 편집' : '방명록 작성'}</h2><p className="mt-1 text-[11px] font-medium text-gray-500">{currentUser ? `${signedInName}(으)로 작성합니다.` : '비밀번호는 나중에 글을 편집할 때 사용합니다.'}</p></div>
              <button type="button" aria-label="방명록 작성 창 닫기" onClick={closeComposer} className="cursor-pointer rounded-full bg-gray-100 p-2.5 text-gray-500 transition hover:bg-gray-200 hover:text-gray-900"><X className="h-5 w-5" /></button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-3">
              {!currentUser && <div><label className="mb-1 block text-[11px] font-bold text-gray-600">작성자 닉네임</label>{editingEntry?.authorName === '익명' ? <div className="rounded-xl border border-gray-200 bg-gray-100 p-3 text-xs font-bold text-gray-500">익명 · 이름은 변경할 수 없습니다.</div> : <input type="text" value={authorName} onChange={(event) => setAuthorName(event.target.value)} placeholder="미입력 시 익명" maxLength={50} className="w-full rounded-xl border border-gray-200 bg-gray-50 p-3 text-base font-semibold outline-none transition focus:border-[#ff5f35] focus:bg-white" />}</div>}
              <div><label className="mb-1 block text-[11px] font-bold text-gray-600">메시지 내용</label><textarea value={content} onChange={(event) => setContent(event.target.value)} placeholder="따뜻한 응원의 한마디를 남겨주세요" rows={5} maxLength={1000} required className="w-full resize-none rounded-xl border border-gray-200 bg-gray-50 p-3 text-base font-semibold outline-none transition focus:border-[#ff5f35] focus:bg-white" /></div>
              {!currentUser && <div><label className="mb-1 block text-[11px] font-bold text-gray-600">{editingEntry ? '작성 비밀번호' : '편집 비밀번호'}</label><div className="relative"><KeyRound className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" /><input type="password" value={editPassword} onChange={(event) => setEditPassword(event.target.value)} placeholder={editingEntry ? '작성할 때 설정한 비밀번호' : '4자 이상 입력'} minLength={editingEntry ? undefined : 4} required className="w-full rounded-xl border border-gray-200 bg-gray-50 py-3 pl-10 pr-3 text-base font-semibold outline-none transition focus:border-[#ff5f35] focus:bg-white" /></div></div>}
              <div className="flex items-center justify-between pt-2">
                <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={isSecret} onChange={(event) => setIsSecret(event.target.checked)} className="h-4 w-4 cursor-pointer rounded accent-[#ff5f35]" /><span className="flex items-center gap-1 text-xs font-bold text-gray-700"><Lock className="h-3.5 w-3.5 text-gray-400" /> 비밀글</span></label>
                <div className="flex items-center gap-2">{editingEntry && <button type="button" disabled={submitting} onClick={() => void handleDeleteOwnEntry()} className="flex cursor-pointer items-center gap-1.5 rounded-full px-4 py-3 text-xs font-extrabold text-red-600 transition hover:bg-red-50"><Trash2 className="h-3.5 w-3.5" />삭제</button>}<button type="submit" disabled={submitting || !content.trim()} className={clsx('flex items-center gap-2 rounded-full px-6 py-3 text-xs font-extrabold transition', content.trim() && !submitting ? 'cursor-pointer bg-[#171714] text-white shadow-[3px_3px_0_#ff5f35]' : 'cursor-not-allowed bg-gray-200 text-gray-400')}><Send className="h-3.5 w-3.5" />{editingEntry ? '변경 저장' : '작성 완료'}</button></div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default GuestbookPage;
