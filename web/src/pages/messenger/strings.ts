// Messenger copy (ko / en). Follows the product language from the server.
import { useLocale } from '../../lib/i18n';

const ko = {
  title: '메신저', search: '검색', searchPh: '검색', connecting: '연결 중…', updating: '새로 고치는 중…',
  tachi: '타치', messages: '메시지', chats: '대화', noResults: '찾는 결과가 없어요',
  you: '나', typing: '입력 중…', tachiTyping: '타치가 답을 쓰는 중…', photo: '사진', card: '카드', deleted: '삭제된 메시지',
  online: '온라인', lastSeen: '마지막 접속 {t}', members: '멤버 {n}명', onlineN: '{n}명 온라인', tachiAlways: 'AI 동반자 · 항상 곁에',
  tachiPersonal: '나만 보는 타치와의 대화', seniorTachi: '어머님과 타치의 1:1', scheduling: '일정 조율',
  unread: '읽지 않은 메시지', today: '오늘', yesterday: '어제', edited: '수정됨', sending: '보내는 중', failed: '보내지 못했어요',
  retry: '다시 보내기', discard: '지우기', reply: '답장', copy: '복사', edit: '수정', del: '삭제', copied: '복사했어요',
  delConfirm: '모두에게서 삭제할까요?', cancel: '취소', editing: '메시지 수정', replyingTo: '{name}에게 답장',
  write: '메시지 쓰기', writeTachi: '타치에게 말하기', send: '보내기', attach: '사진 보내기', mic: '말로 쓰기', micStop: '받아쓰기 멈추기',
  jump: '맨 아래로', newGroup: '새 그룹 만들기', newDm: '1:1 대화 시작', groupName: '그룹 이름',
  pickMembers: '함께할 사람', pickPerson: '누구와 대화할까요?', create: '만들기', popOut: '새 창으로 띄우기',
  pin: '맨 위에 고정', unpin: '고정 해제', back: '뒤로', emptyPane: '대화를 고르세요',
  emptyPaneHint: '왼쪽 목록에서 대화를 누르면 여기에 열려요.', noMessages: '아직 메시지가 없어요', loadingOlder: '이전 메시지 불러오는 중…',
  pickPersona: '누구로 들어갈까요?', stage: '여러 사람 동시 보기', artifact: '계획 보기', close: '닫기',
  menu: '메뉴', textSize: '글씨 크기', sizeL: '크게', sizeXL: '아주 크게', sizeSample: '가나다 Aa',
  replyNote: '타치의 메시지에 답장하면 타치가 대답해요',
  pinned: '고정된 안내', searchChat: '이 대화에서 찾기', findOf: '{i}/{n}', noHits: '없어요', findPrev: '이전 결과', findNext: '다음 결과',
  kbHide: '답 버튼 숨기기', kbShow: '답 버튼 보기', kbTitle: '타치가 제안한 답', aiCompanion: 'AI 동반자',
  info: '정보', openInfo: '대화 정보 보기', photos: '사진', membersTitle: '멤버',
  aboutTachi: '들려주시는 이야기를 기억으로 모아 두고, 언제든 다시 꺼내 드려요.',
  aboutPersonal: '어머님 이야기를 묻거나, 가족방 요약과 전달을 부탁할 수 있어요. 이 대화는 나만 봐요.',
  aboutSeniorTachi: '어머님이 타치와 나누는 대화예요. 어머님이 가족과 나누기로 한 것만 보여요.',
  aboutSide: '가족 일정을 맞추는 대화예요.',
};
type Dict = typeof ko;
const en: Dict = {
  title: 'Messenger', search: 'Search', searchPh: 'Search', connecting: 'Connecting…', updating: 'Updating…',
  tachi: 'Tachi', messages: 'Messages', chats: 'Chats', noResults: 'No results',
  you: 'You', typing: 'typing…', tachiTyping: 'Tachi is writing…', photo: 'Photo', card: 'Card', deleted: 'Deleted message',
  online: 'online', lastSeen: 'last seen {t}', members: '{n} members', onlineN: '{n} online', tachiAlways: 'AI companion · always here',
  tachiPersonal: 'Your private chat with Tachi', seniorTachi: 'Mom and Tachi, 1:1', scheduling: 'Scheduling',
  unread: 'Unread messages', today: 'Today', yesterday: 'Yesterday', edited: 'edited', sending: 'Sending', failed: "Couldn't send",
  retry: 'Retry', discard: 'Discard', reply: 'Reply', copy: 'Copy', edit: 'Edit', del: 'Delete', copied: 'Copied',
  delConfirm: 'Delete for everyone?', cancel: 'Cancel', editing: 'Editing message', replyingTo: 'Reply to {name}',
  write: 'Message', writeTachi: 'Message Tachi', send: 'Send', attach: 'Send a photo', mic: 'Dictate', micStop: 'Stop dictation',
  jump: 'Jump to latest', newGroup: 'New group', newDm: 'New direct chat', groupName: 'Group name',
  pickMembers: 'Members', pickPerson: 'Who do you want to talk to?', create: 'Create', popOut: 'Open in new window',
  pin: 'Pin to top', unpin: 'Unpin', back: 'Back', emptyPane: 'Pick a chat',
  emptyPaneHint: 'Tap a chat in the list and it opens here.', noMessages: 'No messages yet', loadingOlder: 'Loading earlier messages…',
  pickPersona: 'Who are you?', stage: 'Everyone at once', artifact: 'Open plan', close: 'Close',
  menu: 'Menu', textSize: 'Text size', sizeL: 'Large', sizeXL: 'Extra large', sizeSample: 'Aa',
  replyNote: 'Reply to one of Tachi\'s messages and Tachi will answer',
  pinned: 'Pinned', searchChat: 'Search this chat', findOf: '{i} of {n}', noHits: 'No matches', findPrev: 'Previous match', findNext: 'Next match',
  kbHide: 'Hide reply buttons', kbShow: 'Show reply buttons', kbTitle: 'Answers Tachi suggests', aiCompanion: 'AI companion',
  info: 'Info', openInfo: 'Chat info', photos: 'Photos', membersTitle: 'Members',
  aboutTachi: 'Keeps the stories you tell as memories and brings them back whenever you like.',
  aboutPersonal: 'Ask about Mom, get a catch-up of the family group, or have Tachi relay a message. Only you see this chat.',
  aboutSeniorTachi: 'Mom\'s conversation with Tachi. You see only what she chose to share with the family.',
  aboutSide: 'A chat for finding a time that works for the family.',
};
export type MKey = keyof Dict;
export function useM(): (k: MKey, vars?: Record<string, string | number>) => string {
  const d = useLocale() === 'ko' ? ko : en;
  return (k, vars) => {
    const raw = d[k] ?? k;
    return vars ? raw.replace(/\{(\w+)\}/g, (_, x) => String(vars[x] ?? '')) : raw;
  };
}
