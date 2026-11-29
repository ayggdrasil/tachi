// Messenger copy (ko / en). Follows the product language from the server.
import { useLocale } from '../../lib/i18n';

const ko = {
  title: '메신저', search: '검색', searchPh: '대화와 메시지 검색', connecting: '연결 중…', updating: '새로 고치는 중…',
  all: '전체', tachi: '타치', groups: '그룹', direct: '1:1', messages: '메시지', chats: '대화', noResults: '찾는 결과가 없어요',
  you: '나', typing: '입력 중…', tachiTyping: '타치가 답을 쓰는 중…', photo: '사진', card: '카드', deleted: '삭제된 메시지',
  online: '온라인', lastSeen: '마지막 접속 {t}', members: '멤버 {n}명', onlineN: '{n}명 온라인', tachiAlways: 'AI 동반자 · 항상 곁에',
  tachiPersonal: '나만 보는 타치와의 대화', seniorTachi: '어머님과 타치의 1:1', scheduling: '일정 조율',
  unread: '읽지 않은 메시지', today: '오늘', yesterday: '어제', edited: '수정됨', sending: '보내는 중', failed: '보내지 못했어요',
  retry: '다시 보내기', discard: '지우기', reply: '답장', copy: '복사', edit: '수정', del: '삭제', copied: '복사했어요',
  delConfirm: '모두에게서 삭제할까요?', cancel: '취소', editing: '메시지 수정', replyingTo: '{name}에게 답장',
  write: '메시지 쓰기', writeTachi: '타치에게 말하기', send: '보내기', attach: '사진 보내기', mic: '말로 쓰기', micStop: '받아쓰기 멈추기',
  jump: '맨 아래로', newChat: '새 대화', newGroup: '새 그룹', newDm: '1:1 대화', myTachi: '나의 타치', groupName: '그룹 이름',
  pickMembers: '함께할 사람', create: '만들기', openSplit: '옆 창에 열기', popOut: '새 창으로 띄우기', closePane: '창 닫기',
  pin: '맨 위에 고정', unpin: '고정 해제', back: '뒤로', windows: '열린 창', emptyPane: '왼쪽에서 대화를 고르세요',
  emptyPaneHint: '⌘/Ctrl+클릭으로 옆 창에 열 수 있어요. 창은 3개까지.', noMessages: '아직 메시지가 없어요', loadingOlder: '이전 메시지 불러오는 중…',
  pickPersona: '누구로 들어갈까요?', stage: '멀티 창 데모', largeText: '큰 글씨', artifact: '계획 보기', close: '닫기',
  shortcuts: '단축키: ⌘K 검색 · Alt+↑↓ 대화 이동 · ↑ 마지막 메시지 수정 · Esc 닫기',
  replyNote: '타치의 메시지에 답장하면 타치가 대답해요', youLabel: '나',
  pinned: '고정된 안내', searchChat: '이 대화에서 찾기', findOf: '{i}/{n}', noHits: '없어요', findPrev: '이전 결과', findNext: '다음 결과',
  kbHide: '답 버튼 숨기기', kbShow: '답 버튼 보기', kbTitle: '타치가 제안한 답', aiCompanion: 'AI 동반자',
};
type Dict = typeof ko;
const en: Dict = {
  title: 'Messenger', search: 'Search', searchPh: 'Search chats and messages', connecting: 'Connecting…', updating: 'Updating…',
  all: 'All', tachi: 'Tachi', groups: 'Groups', direct: 'Direct', messages: 'Messages', chats: 'Chats', noResults: 'No results',
  you: 'You', typing: 'typing…', tachiTyping: 'Tachi is writing…', photo: 'Photo', card: 'Card', deleted: 'Deleted message',
  online: 'online', lastSeen: 'last seen {t}', members: '{n} members', onlineN: '{n} online', tachiAlways: 'AI companion · always here',
  tachiPersonal: 'Your private chat with Tachi', seniorTachi: 'Mom and Tachi, 1:1', scheduling: 'Scheduling',
  unread: 'Unread messages', today: 'Today', yesterday: 'Yesterday', edited: 'edited', sending: 'Sending', failed: "Couldn't send",
  retry: 'Retry', discard: 'Discard', reply: 'Reply', copy: 'Copy', edit: 'Edit', del: 'Delete', copied: 'Copied',
  delConfirm: 'Delete for everyone?', cancel: 'Cancel', editing: 'Editing message', replyingTo: 'Reply to {name}',
  write: 'Message', writeTachi: 'Message Tachi', send: 'Send', attach: 'Send a photo', mic: 'Dictate', micStop: 'Stop dictation',
  jump: 'Jump to latest', newChat: 'New chat', newGroup: 'New group', newDm: 'Direct message', myTachi: 'My Tachi', groupName: 'Group name',
  pickMembers: 'Members', create: 'Create', openSplit: 'Open side by side', popOut: 'Open in new window', closePane: 'Close window',
  pin: 'Pin to top', unpin: 'Unpin', back: 'Back', windows: 'Open windows', emptyPane: 'Pick a chat on the left',
  emptyPaneHint: '⌘/Ctrl+click opens it side by side. Up to 3 windows.', noMessages: 'No messages yet', loadingOlder: 'Loading earlier messages…',
  pickPersona: 'Who are you?', stage: 'Multi-window demo', largeText: 'Large text', artifact: 'Open plan', close: 'Close',
  shortcuts: 'Shortcuts: ⌘K search · Alt+↑↓ next chat · ↑ edit last · Esc close',
  replyNote: 'Reply to one of Tachi\'s messages and Tachi will answer', youLabel: 'You',
  pinned: 'Pinned', searchChat: 'Search this chat', findOf: '{i} of {n}', noHits: 'No matches', findPrev: 'Previous match', findNext: 'Next match',
  kbHide: 'Hide reply buttons', kbShow: 'Show reply buttons', kbTitle: 'Answers Tachi suggests', aiCompanion: 'AI companion',
};
export type MKey = keyof Dict;
export function useM(): (k: MKey, vars?: Record<string, string | number>) => string {
  const d = useLocale() === 'ko' ? ko : en;
  return (k, vars) => {
    const raw = d[k] ?? k;
    return vars ? raw.replace(/\{(\w+)\}/g, (_, x) => String(vars[x] ?? '')) : raw;
  };
}
