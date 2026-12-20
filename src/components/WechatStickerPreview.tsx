import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GnmStickerItem, GnmStickerPackRecord } from '../types/gnmLab.js';
import { withStickerCacheBust } from './StickerStudioEditor.js';

type WechatRoomId = 'office' | 'besties' | 'family';

interface WechatFriendProfile {
  name: string;
  initial: string;
  color: string;
}

interface WechatRoomPreset {
  id: WechatRoomId;
  label: string;
  timeStamp: string;
  friends: WechatFriendProfile[];
  openingMessages: Array<{
    friendIndex: number;
    text: string;
  }>;
  replyTemplates: Array<(caption: string) => string>;
}

const WECHAT_ROOMS: WechatRoomPreset[] = [
  {
    id: 'office',
    label: '摸鱼互助群(42)',
    timeStamp: '17:28',
    friends: [
      { name: '阿凯 · 产品', initial: '凯', color: '#4c7ef3' },
      { name: '小琳 · 设计', initial: '琳', color: '#e66a8f' },
      { name: '老周 · 前端', initial: '周', color: '#3aa675' },
    ],
    openingMessages: [
      { friendIndex: 0, text: '老板刚刚问周报写完了没？' },
      { friendIndex: 1, text: '救命周五下午五点半突然拉会😭' },
    ],
    replyTemplates: [
      (cap) => `哈哈哈哈这张「${cap}」太传神了！已偷图😂`,
      () => '绝了，今晚就用这张回复老板',
      () => '救命这表情包哪里做的，求发原图！',
      (cap) => `「${cap}」直接演我上班精神状态哈哈哈`,
      () => '已火速右键添加到表情，谢谢打工人嘴替🙏',
    ],
  },
  {
    id: 'besties',
    label: '闺蜜吃瓜小分队(5)',
    timeStamp: '21:14',
    friends: [
      { name: '桃子', initial: '桃', color: '#f07b5e' },
      { name: '晚晚', initial: '晚', color: '#8f6be8' },
      { name: '阿宁', initial: '宁', color: '#39a0b8' },
    ],
    openingMessages: [
      { friendIndex: 0, text: '姐妹们快看刚刚热搜那个大瓜！！' },
      { friendIndex: 1, text: '啥情况？快展开说说我瓜子都嗑好了🍉' },
    ],
    replyTemplates: [
      (cap) => `笑死我了，这张「${cap}」怎么跟你本人一模一样🤣`,
      () => '救命这表情包哪里做的，求发原图！我也要做一套',
      (cap) => `哈哈哈哈「${cap}」已存！以后群里斗图稳赢`,
      () => '颜值高就算了，做表情包怎么还这么有网感啊！',
      () => '已偷图！！今晚朋友圈评论区就靠它了✨',
    ],
  },
  {
    id: 'family',
    label: '相亲相爱一家人(18)',
    timeStamp: '08:45',
    friends: [
      { name: '二姨', initial: '姨', color: '#e08a3c' },
      { name: '老爸', initial: '爸', color: '#3b82a6' },
      { name: '表弟', initial: '弟', color: '#5b8c5a' },
    ],
    openingMessages: [
      { friendIndex: 0, text: '宝贝最近工作忙不忙呀，记得按时吃饭哦~' },
      { friendIndex: 1, text: '【转发】早起喝温水的十个好处，家人们都看看' },
    ],
    replyTemplates: [
      (cap) => `哈哈哈哈这张「${cap}」太可爱啦，二姨也收藏一个！`,
      () => '哟，这个动态小表情真好看，发给姑姑也看看😊',
      () => '姐你这表情包哪儿弄的，给我也整一套！',
      (cap) => `「${cap}」哈哈真精神，周末回家吃饭呀~`,
      () => '比那些中老年表情包洋气多了哈哈哈👍',
    ],
  },
];

interface ChatMessage {
  id: string;
  sender: 'friend' | 'me';
  friend?: WechatFriendProfile;
  text?: string;
  sticker?: {
    itemId: string;
    caption: string;
    previewUrl: string;
    staticPngUrl: string;
    isGif: boolean;
  };
}

function buildOpeningMessages(room: WechatRoomPreset): ChatMessage[] {
  return room.openingMessages.map((m, idx) => ({
    id: `open-${room.id}-${idx}`,
    sender: 'friend',
    friend: room.friends[m.friendIndex] || room.friends[0],
    text: m.text,
  }));
}

export interface WechatStickerPreviewProps {
  pack: GnmStickerPackRecord;
  cacheVersion?: string;
  copiedId?: string | null;
  onCopyImage: (imageUrl: string, key: string, label: string) => Promise<void> | void;
}

export const WechatStickerPreview: React.FC<WechatStickerPreviewProps> = ({
  pack,
  cacheVersion,
  copiedId,
  onCopyImage,
}) => {
  const [roomId, setRoomId] = useState<WechatRoomId>('office');
  const [darkMode, setDarkMode] = useState(false);

  const hasAnyGif = useMemo(
    () => Boolean(pack.comboGifUrl) || pack.items.some((item) => Boolean(item.gifUrl)),
    [pack.comboGifUrl, pack.items]
  );
  const comboGifSrc = useMemo(
    () => (pack.comboGifUrl ? withStickerCacheBust(pack.comboGifUrl, cacheVersion) : ''),
    [pack.comboGifUrl, cacheVersion]
  );
  const [sendMode, setSendMode] = useState<'gif' | 'static'>(() =>
    hasAnyGif ? 'gif' : 'static'
  );

  // When a pack gains its first GIF, smoothly default to sending GIF
  const prevHasAnyGifRef = useRef(hasAnyGif);
  useEffect(() => {
    if (!prevHasAnyGifRef.current && hasAnyGif) {
      setSendMode('gif');
    }
    prevHasAnyGifRef.current = hasAnyGif;
  }, [hasAnyGif]);

  const currentRoom = useMemo(
    () => WECHAT_ROOMS.find((r) => r.id === roomId) || WECHAT_ROOMS[0]!,
    [roomId]
  );

  const [messages, setMessages] = useState<ChatMessage[]>(() =>
    buildOpeningMessages(currentRoom)
  );
  const [activeStickerMsgId, setActiveStickerMsgId] = useState<string | null>(null);

  const replyTimersRef = useRef<number[]>([]);
  const replyCounterRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const clearPendingReplies = useCallback(() => {
    for (const tid of replyTimersRef.current) {
      window.clearTimeout(tid);
    }
    replyTimersRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearPendingReplies();
    };
  }, [clearPendingReplies]);

  // Reset opening thread when switching rooms
  const handleSelectRoom = (nextRoomId: WechatRoomId) => {
    if (nextRoomId === roomId) return;
    clearPendingReplies();
    const targetRoom = WECHAT_ROOMS.find((r) => r.id === nextRoomId) || WECHAT_ROOMS[0]!;
    setRoomId(nextRoomId);
    setMessages(buildOpeningMessages(targetRoom));
    setActiveStickerMsgId(null);
  };

  const handleClearChat = () => {
    clearPendingReplies();
    setMessages(buildOpeningMessages(currentRoom));
    setActiveStickerMsgId(null);
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages.length]);

  const handleSendSticker = (item: GnmStickerItem) => {
    const version = item.updatedAt || cacheVersion;
    const staticPngUrl = withStickerCacheBust(item.stickerUrl, version);
    const useGif = sendMode === 'gif' && Boolean(item.gifUrl);
    const previewUrl = useGif
      ? withStickerCacheBust(item.gifUrl!, version)
      : staticPngUrl;

    const msgId = `me-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const sentMessage: ChatMessage = {
      id: msgId,
      sender: 'me',
      sticker: {
        itemId: item.id,
        caption: item.caption,
        previewUrl,
        staticPngUrl,
        isGif: useGif,
      },
    };

    setMessages((prev) => [...prev, sentMessage]);

    const roomSnapshot = currentRoom;
    const idx = replyCounterRef.current++;
    const friend = roomSnapshot.friends[idx % roomSnapshot.friends.length] || roomSnapshot.friends[0]!;
    const template =
      roomSnapshot.replyTemplates[idx % roomSnapshot.replyTemplates.length] ||
      roomSnapshot.replyTemplates[0]!;
    const replyText = template(item.caption || item.moodLabel || '这张图');

    const timerId = window.setTimeout(() => {
      setMessages((prev) => [
        ...prev,
        {
          id: `reply-${Date.now()}-${idx}`,
          sender: 'friend',
          friend,
          text: replyText,
        },
      ]);
      replyTimersRef.current = replyTimersRef.current.filter((id) => id !== timerId);
    }, 650);

    replyTimersRef.current.push(timerId);
  };

  const handleSendComboGif = () => {
    if (!comboGifSrc) return;
    const msgId = `me-combo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const sentMessage: ChatMessage = {
      id: msgId,
      sender: 'me',
      sticker: {
        itemId: 'combo-gif',
        caption: '变脸鬼畜合体',
        previewUrl: comboGifSrc,
        staticPngUrl: comboGifSrc,
        isGif: true,
      },
    };
    setMessages((prev) => [...prev, sentMessage]);

    const roomSnapshot = currentRoom;
    const idx = replyCounterRef.current++;
    const friend =
      roomSnapshot.friends[idx % roomSnapshot.friends.length] || roomSnapshot.friends[0]!;
    const comboReplies = [
      '哈哈哈哈这个变脸鬼畜动图太魔性了！已偷图😂',
      '救命！！怎么还会连环变脸的，求发原图！！',
      '笑死我了，这张变脸动图直接把群聊氛围拉满🔥',
    ];
    const replyText = comboReplies[idx % comboReplies.length]!;

    const timerId = window.setTimeout(() => {
      setMessages((prev) => [
        ...prev,
        {
          id: `reply-${Date.now()}-${idx}`,
          sender: 'friend',
          friend,
          text: replyText,
        },
      ]);
      replyTimersRef.current = replyTimersRef.current.filter((id) => id !== timerId);
    }, 650);

    replyTimersRef.current.push(timerId);
  };

  return (
    <div className="gnm-wechat-stage" data-testid="wechat-sticker-preview">
      {/* 顶栏控制：群聊切换 + 微信浅/深色 + 清空 */}
      <div className="gnm-wechat-controls">
        <div className="gnm-wechat-room-pills" role="group" aria-label="切换微信测试群聊">
          {WECHAT_ROOMS.map((room) => (
            <button
              key={room.id}
              type="button"
              className={`gnm-chip ${roomId === room.id ? 'active' : ''}`}
              onClick={() => handleSelectRoom(room.id)}
            >
              {room.label}
            </button>
          ))}
        </div>

        <div className="gnm-wechat-mode-actions">
          <div className="gnm-segmented-2 gnm-wechat-theme-toggle">
            <button
              type="button"
              className={`gnm-segmented-btn ${!darkMode ? 'active' : ''}`}
              onClick={() => setDarkMode(false)}
            >
              ☀️ 浅色微信
            </button>
            <button
              type="button"
              className={`gnm-segmented-btn ${darkMode ? 'active' : ''}`}
              onClick={() => setDarkMode(true)}
            >
              🌙 深色微信
            </button>
          </div>
          <button
            type="button"
            className="gnm-btn small"
            onClick={handleClearChat}
            title="清空当前试发对话"
          >
            清空对话
          </button>
        </div>
      </div>

      {/* 微信聊天窗口主容器 */}
      <div className={`gnm-wechat-shell ${darkMode ? 'dark' : 'light'}`}>
        <div className="gnm-wechat-topbar">
          <span className="gnm-wechat-back">‹ 微信</span>
          <span className="gnm-wechat-room-title">{currentRoom.label}</span>
          <span className="gnm-wechat-more">···</span>
        </div>

        <div className="gnm-wechat-messages" ref={scrollRef}>
          <div className="gnm-wechat-time">{currentRoom.timeStamp}</div>

          {messages.map((msg) => {
            if (msg.sender === 'friend') {
              return (
                <div key={msg.id} className="gnm-wechat-row friend">
                  <div
                    className="gnm-wechat-avatar friend"
                    style={{ background: msg.friend?.color || '#5c85d6' }}
                  >
                    {msg.friend?.initial || '友'}
                  </div>
                  <div className="gnm-wechat-msg-col">
                    <span className="gnm-wechat-sender-name">{msg.friend?.name}</span>
                    <div className="gnm-wechat-bubble">{msg.text}</div>
                  </div>
                </div>
              );
            }

            const sticker = msg.sticker;
            if (!sticker) return null;
            const copyKey = `wx-${msg.id}`;
            const isCopied = copiedId === copyKey;
            const isExpanded = activeStickerMsgId === msg.id;

            return (
              <div
                key={msg.id}
                className={`gnm-wechat-row me ${isExpanded ? 'actions-open' : ''}`}
              >
                <div className="gnm-wechat-msg-col me">
                  <div
                    className="gnm-wechat-sticker-msg"
                    onClick={() =>
                      setActiveStickerMsgId((cur) => (cur === msg.id ? null : msg.id))
                    }
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setActiveStickerMsgId((cur) => (cur === msg.id ? null : msg.id));
                      }
                    }}
                    title="点击展开复制与保存按钮"
                  >
                    <img
                      src={sticker.previewUrl}
                      alt={sticker.caption}
                      className="gnm-wechat-sticker-img"
                    />
                    {sticker.isGif && (
                      <span className="gnm-wechat-gif-tag">GIF</span>
                    )}
                    <div
                      className="gnm-wechat-sticker-quickbar"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        className={`gnm-wechat-quick-pill ${isCopied ? 'copied' : ''}`}
                        onClick={() =>
                          void onCopyImage(sticker.staticPngUrl, copyKey, sticker.caption)
                        }
                      >
                        {isCopied ? '✅ 已复制' : '📋 复制去真微信发'}
                      </button>
                      <a
                        className="gnm-wechat-quick-pill"
                        href={sticker.previewUrl}
                        download={`${pack.subjectLabel}-${sticker.caption}.${
                          sticker.isGif ? 'gif' : 'png'
                        }`}
                      >
                        ↓ 保存
                      </a>
                    </div>
                  </div>
                </div>
                <div className="gnm-wechat-avatar me">
                  {pack.sourceImageUrl ? (
                    <img src={pack.sourceImageUrl} alt={pack.subjectLabel} />
                  ) : (
                    <span>我</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* 底部模拟输入栏 + 表情托盘 */}
        <div className="gnm-wechat-tray">
          <div className="gnm-wechat-tray-header">
            <span className="gnm-wechat-tray-hint">
              👇 点一下任意表情，立即发进「{currentRoom.label}」试看白边与群友反应
            </span>
            <div className="gnm-wechat-send-toggle" role="group" aria-label="发送格式切换">
              <button
                type="button"
                className={`gnm-wechat-send-btn ${sendMode === 'gif' ? 'active' : ''}`}
                onClick={() => setSendMode('gif')}
                title={
                  hasAnyGif
                    ? '有动图的表情优先发动态 GIF，其余发静态白边'
                    : '尚未合成动图，可在「贴纸套包」点击 🎬 秒级合成动态 GIF'
                }
              >
                发动态 GIF
              </button>
              <button
                type="button"
                className={`gnm-wechat-send-btn ${sendMode === 'static' ? 'active' : ''}`}
                onClick={() => setSendMode('static')}
              >
                发静态白边
              </button>
            </div>
          </div>

          <div className="gnm-wechat-tray-grid">
            {comboGifSrc && (
              <button
                type="button"
                className="gnm-wechat-tray-item combo"
                onClick={handleSendComboGif}
                data-testid="wechat-tray-combo-gif"
                title="点击发送「鬼畜变脸合体动图」到群聊"
              >
                <div className="gnm-wechat-tray-thumb">
                  <img src={comboGifSrc} alt="变脸鬼畜合体动图" />
                  <span className="gnm-wechat-tray-combo-badge">🎬 变脸动图</span>
                </div>
                <span className="gnm-wechat-tray-caption">变脸合体</span>
              </button>
            )}
            {pack.items.map((item) => {
              const version = item.updatedAt || cacheVersion;
              const useGifThumb = sendMode === 'gif' && Boolean(item.gifUrl);
              const thumbSrc = useGifThumb
                ? withStickerCacheBust(item.gifUrl!, version)
                : withStickerCacheBust(item.stickerUrl, version);

              return (
                <button
                  key={item.id}
                  type="button"
                  className="gnm-wechat-tray-item"
                  onClick={() => handleSendSticker(item)}
                  title={`点击发送「${item.caption}」到群聊`}
                >
                  <div className="gnm-wechat-tray-thumb">
                    <img src={thumbSrc} alt={item.caption} />
                    {item.gifUrl && (
                      <span className="gnm-wechat-tray-gif-badge">GIF</span>
                    )}
                  </div>
                  <span className="gnm-wechat-tray-caption">{item.caption}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
