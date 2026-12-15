import type { AspectRatio, IpPlatformCardPublic } from '../types.js';

export const DEFAULT_PHOTO_SHOOT_ASPECT_RATIO: AspectRatio = '9:16';

export const PHOTO_SHOOT_RATIO_OPTIONS: Array<{ id: AspectRatio; label: string }> = [
  { id: '9:16', label: '9:16 竖屏默认' },
  { id: '3:4', label: '3:4 小红书' },
  { id: '1:1', label: '1:1 朋友圈' },
  { id: '4:3', label: '4:3 插图' },
  { id: '16:9', label: '16:9 封面' },
];

/**
 * 场景写真工坊平台切换默认画幅策略：
 * - 竖屏及移动端平台统一默认 9:16（手机全屏竖图，直发抖音/视频号或一键转竖屏动态视频免裁切）；
 * - 仅横屏原生平台（16:9 / 4:3，如公众号、B站）自动切换到横屏默认画幅；
 * - 用户在工坊顶栏手动点击任意画幅按钮时，随时可自由覆盖。
 */
export function resolvePhotoShootPlatformDefaultRatio(
  platform?: Pick<IpPlatformCardPublic, 'defaultAspectRatio'> | null
): AspectRatio {
  if (
    platform &&
    (platform.defaultAspectRatio === '16:9' || platform.defaultAspectRatio === '4:3')
  ) {
    return platform.defaultAspectRatio;
  }
  return DEFAULT_PHOTO_SHOOT_ASPECT_RATIO;
}

/**
 * 企划拍摄（单套 / 批量 / 带入自由区）时的画幅解析：
 * 始终以用户当前在工坊顶栏选中的 activeAspectRatio 为最高优先级，
 * 避免旧企划卡保存的 recommendedAspectRatio（如之前在小红书生成的 3:4）静默覆盖用户当前画幅。
 */
export function resolveCampaignShootAspectRatio(
  activeAspectRatio: AspectRatio | undefined,
  campaignRecommended?: AspectRatio
): AspectRatio {
  return activeAspectRatio || campaignRecommended || DEFAULT_PHOTO_SHOOT_ASPECT_RATIO;
}
