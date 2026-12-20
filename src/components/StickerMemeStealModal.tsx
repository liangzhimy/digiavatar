import React, { useCallback, useEffect, useState } from 'react';
import type {
  GnmStickerPackRecord,
  StickerCameraAngleId,
} from '../types/gnmLab.js';

const MEME_QUICK_CAPTIONS = [
  '我真的会谢',
  '老板你看合理吗',
  '微笑中透露疲惫',
  '细说展开讲讲',
  '已老实求放过',
];

const MEME_CAMERA_ANGLE_OPTIONS: Array<{
  id: StickerCameraAngleId;
  label: string;
  hint: string;
}> = [
  { id: 'classic-bust', label: '原图自然视角', hint: '忠实还原参考图头姿与神态' },
  { id: 'wide-05x', label: '0.5x 广角贴脸', hint: '超广角怼脸拍，搞笑张力翻倍' },
  { id: 'top-down-puppy', label: '高机位俯拍', hint: '俯拍仰望狗狗眼，委屈撒娇感拉满' },
  { id: 'low-angle-boss', label: '低机位大佬', hint: '低机位仰拍，自带大佬压迫气场' },
];

const MEME_GESTURE_CHIPS = ['扶额无语', '捂嘴偷笑', '双手比心', '竖大拇指点赞'];

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取参考表情图片失败'));
    reader.readAsDataURL(file);
  });
}

export interface StickerMemeStealSubmitPayload {
  referenceImageDataUrl: string;
  caption: string;
  cameraAngle: StickerCameraAngleId;
  gestureProp?: string;
  targetPackId?: string;
}

export interface StickerMemeStealModalProps {
  open: boolean;
  subjectDisplayName: string;
  activePack: GnmStickerPackRecord | null;
  isOnline: boolean;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: StickerMemeStealSubmitPayload) => Promise<void>;
}

export const StickerMemeStealModal: React.FC<StickerMemeStealModalProps> = ({
  open,
  subjectDisplayName,
  activePack,
  isOnline,
  submitting,
  onClose,
  onSubmit,
}) => {
  const canAppendToActivePack = Boolean(activePack && activePack.items.length < 16);

  const [referenceImageDataUrl, setReferenceImageDataUrl] = useState('');
  const [referenceFileName, setReferenceFileName] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const [caption, setCaption] = useState('我真的会谢');
  const [cameraAngle, setCameraAngle] = useState<StickerCameraAngleId>('classic-bust');
  const [gestureProp, setGestureProp] = useState('');
  const [saveTarget, setSaveTarget] = useState<'append' | 'new'>(
    canAppendToActivePack ? 'append' : 'new'
  );

  // 每次打开弹窗时同步默认保存去向与重置局部报错
  useEffect(() => {
    if (!open) return;
    setSaveTarget(canAppendToActivePack ? 'append' : 'new');
    setLocalError(null);
    setDragOver(false);
  }, [open, canAppendToActivePack]);

  const loadReferenceFile = useCallback(async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setLocalError('请上传常见图片格式（PNG / JPG / WebP）的爆款表情或人像截图');
      return;
    }
    try {
      setLocalError(null);
      const dataUrl = await fileToDataUrl(file);
      setReferenceImageDataUrl(dataUrl);
      setReferenceFileName(file.name || '剪贴板图片');
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : '读取参考图失败');
    }
  }, []);

  // 弹窗打开时支持直接 Cmd+V / Ctrl+V 粘贴任意表情截图
  useEffect(() => {
    if (!open || submitting) return;
    const handlePaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items || items.length === 0) return;
      for (let i = 0; i < items.length; i++) {
        const clipItem = items[i];
        if (clipItem && clipItem.type.startsWith('image/')) {
          const file = clipItem.getAsFile();
          if (file) {
            e.preventDefault();
            void loadReferenceFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [open, submitting, loadReferenceFile]);

  // Escape 关闭弹窗
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const canSubmit = Boolean(referenceImageDataUrl) && isOnline && !submitting;

  const handleSubmit = () => {
    if (!canSubmit) return;
    setLocalError(null);
    void onSubmit({
      referenceImageDataUrl,
      caption: caption.trim().slice(0, 14) || '我真的会谢',
      cameraAngle,
      gestureProp: gestureProp.trim() || undefined,
      targetPackId:
        canAppendToActivePack && saveTarget === 'append' && activePack
          ? activePack.id
          : undefined,
    });
  };

  return (
    <div
      className="gnm-expr-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gnm-meme-steal-modal-title"
      data-testid="sticker-meme-steal-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="gnm-expr-modal gnm-meme-steal-modal">
        {/* 顶栏 */}
        <div className="gnm-expr-modal-header">
          <div className="gnm-expr-modal-title-group">
            <div className="gnm-card-title" id="gnm-meme-steal-modal-title">
              <span>📸 爆款表情偷神态 · 0 串脸秒变我的贴纸</span>
              <span className="gnm-lab-badge">GNM 3D 偷表情</span>
            </div>
            <div className="gnm-card-sub">
              GNM 3D 骨相引擎会自动剥离原图人脸，只偷取魔性歪头角度与微表情权重，100% 锁定「
              {subjectDisplayName}」本尊骨相生成专属贴纸
            </div>
          </div>

          <div className="gnm-expr-modal-header-right">
            <button
              type="button"
              className="gnm-btn small"
              onClick={onClose}
              disabled={submitting}
            >
              关闭 ✕
            </button>
          </div>
        </div>

        {/* 主体双栏 */}
        <div className="gnm-meme-steal-body">
          {!isOnline && (
            <div className="gnm-error-banner">
              3D 算力当前离线，请待算力就绪后再使用「爆款表情偷神态」。
            </div>
          )}
          {localError && <div className="gnm-error-banner">{localError}</div>}

          <div className="gnm-meme-steal-grid">
            {/* 左列：爆款参考图拖放 / 点击 / Cmd+V 粘贴区 */}
            <div className="gnm-meme-steal-upload-col">
              <div className="gnm-field-label">
                <span>1. 丢入任意爆款表情 / 名场面截图</span>
                <span className="gnm-meme-paste-badge">支持 Cmd+V 粘贴</span>
              </div>

              {referenceImageDataUrl ? (
                <div
                  className={`gnm-meme-preview-wrap ${dragOver ? 'drag-over' : ''}`}
                  data-testid="meme-steal-preview"
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!submitting) setDragOver(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    if (submitting) return;
                    const f = e.dataTransfer.files?.[0];
                    if (f) void loadReferenceFile(f);
                  }}
                >
                  <div className="gnm-meme-preview-frame">
                    <img src={referenceImageDataUrl} alt="参考表情预览" />
                    <span className="gnm-meme-preview-pill">
                      将提取此图 3D 头姿与微表情
                    </span>
                  </div>

                  <div className="gnm-meme-preview-actions">
                    <span className="gnm-meme-file-name" title={referenceFileName}>
                      {referenceFileName || '已载入参考图'}
                    </span>
                    <div className="gnm-meme-preview-btn-group">
                      <label className="gnm-btn small">
                        更换参考图
                        <input
                          type="file"
                          accept="image/*"
                          style={{ display: 'none' }}
                          disabled={submitting}
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) void loadReferenceFile(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="gnm-btn small"
                        disabled={submitting}
                        onClick={() => {
                          setReferenceImageDataUrl('');
                          setReferenceFileName('');
                        }}
                      >
                        清除
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <label
                  className={`gnm-meme-dropzone ${dragOver ? 'drag-over' : ''}`}
                  data-testid="meme-steal-dropzone"
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (!submitting) setDragOver(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    if (submitting) return;
                    const f = e.dataTransfer.files?.[0];
                    if (f) void loadReferenceFile(f);
                  }}
                >
                  <div className="gnm-meme-dropzone-icon">📸</div>
                  <div className="gnm-meme-dropzone-title">
                    {dragOver
                      ? '松手即可载入这张爆款表情！'
                      : '拖入 / 点击上传任意爆款表情包或影视截图'}
                  </div>
                  <div className="gnm-meme-dropzone-hint">
                    也可直接按 <code>Cmd+V</code> / <code>Ctrl+V</code> 粘贴微信聊天里的沙雕表情截图
                  </div>
                  <div className="gnm-meme-dropzone-tip">
                    建议人脸清晰可见，哪怕是明星/动漫/网红表情也能秒偷神态、0 串脸！
                  </div>
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    disabled={submitting}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void loadReferenceFile(f);
                      e.target.value = '';
                    }}
                  />
                </label>
              )}
            </div>

            {/* 右列：配字文案 + 镜头感 + 手势加戏 + 保存去向 */}
            <div className="gnm-meme-steal-controls-col">
              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>2. 配字文案</span>
                  <span>{caption.length}/14</span>
                </div>
                <input
                  type="text"
                  className="gnm-input"
                  maxLength={14}
                  value={caption}
                  disabled={submitting}
                  onChange={(e) => setCaption(e.target.value)}
                  placeholder="输入 1~14 字爆款配文…"
                  data-testid="meme-steal-caption-input"
                />
                <div className="gnm-chip-row">
                  {MEME_QUICK_CAPTIONS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      className={`gnm-chip ${caption === chip ? 'active' : ''}`}
                      disabled={submitting}
                      onClick={() => setCaption(chip)}
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>3. 镜头感选择</span>
                </div>
                <div className="gnm-meme-angle-pills" role="radiogroup" aria-label="偷表情镜头感">
                  {MEME_CAMERA_ANGLE_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={cameraAngle === opt.id}
                      className={`gnm-chip gnm-meme-angle-pill ${
                        cameraAngle === opt.id ? 'active' : ''
                      }`}
                      disabled={submitting}
                      title={opt.hint}
                      onClick={() => setCameraAngle(opt.id)}
                      data-testid={`meme-steal-angle-${opt.id}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="gnm-field">
                <div className="gnm-field-label">
                  <span>4. 可选手势加戏（留空则按原图自然出片）</span>
                  {gestureProp.trim() && (
                    <button
                      type="button"
                      className="gnm-text-link"
                      disabled={submitting}
                      onClick={() => setGestureProp('')}
                    >
                      清空
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  className="gnm-input"
                  maxLength={40}
                  value={gestureProp}
                  disabled={submitting}
                  onChange={(e) => setGestureProp(e.target.value)}
                  placeholder="例如：扶额无语 / 捂嘴偷笑 / 双手比心…"
                  data-testid="meme-steal-gesture-input"
                />
                <div className="gnm-chip-row">
                  {MEME_GESTURE_CHIPS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={`gnm-chip ${gestureProp === g ? 'active' : ''}`}
                      disabled={submitting}
                      onClick={() => setGestureProp(gestureProp === g ? '' : g)}
                    >
                      + {g}
                    </button>
                  ))}
                </div>
              </div>

              {canAppendToActivePack && activePack && (
                <div className="gnm-field">
                  <div className="gnm-field-label">
                    <span>5. 保存去向</span>
                    <span>
                      当前套包 {activePack.items.length}/16 枚
                    </span>
                  </div>
                  <div
                    className="gnm-segmented-2 gnm-segmented-compact"
                    role="radiogroup"
                    aria-label="保存去向"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={saveTarget === 'append'}
                      className={`gnm-segmented-btn ${saveTarget === 'append' ? 'active' : ''}`}
                      disabled={submitting}
                      onClick={() => setSaveTarget('append')}
                      data-testid="meme-steal-target-append"
                    >
                      + 追加到当前套包 (推荐)
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={saveTarget === 'new'}
                      className={`gnm-segmented-btn ${saveTarget === 'new' ? 'active' : ''}`}
                      disabled={submitting}
                      onClick={() => setSaveTarget('new')}
                      data-testid="meme-steal-target-new"
                    >
                      ✨ 新建独立偷表情套包
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* 底部提交栏 */}
        <div className="gnm-expr-footer-tray">
          <div className="gnm-expr-footer-actions">
            <div className="gnm-expr-footer-left">
              <span className="gnm-expr-selection-status">
                主角锁定：<strong>{subjectDisplayName}</strong>
                {canAppendToActivePack && saveTarget === 'append' && activePack
                  ? ` · 生成后将追加进「${activePack.scriptTitle}」`
                  : ' · 将创建全新偷表情专属套包'}
              </span>
            </div>

            <div className="gnm-expr-footer-right">
              <button
                type="button"
                className="gnm-btn small"
                disabled={submitting}
                onClick={onClose}
              >
                取消
              </button>
              <button
                type="button"
                className="gnm-btn primary"
                disabled={!canSubmit}
                onClick={handleSubmit}
                data-testid="meme-steal-submit-btn"
              >
                {submitting
                  ? '正在 3D 偷取神态并生成贴纸…'
                  : '✨ 0 串脸偷神态生成贴纸 (~14s)'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
