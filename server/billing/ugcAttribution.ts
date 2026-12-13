import crypto from 'node:crypto';
import type { CharacterRefinePart } from '../types.js';

const CREATOR_POOLS: Record<string, string[]> = {
  face: [
    '阿哲选角笔记',
    '北岸人像志',
    '拾光镜头',
    '清和面孔集',
    '南风骨相研习社',
    '白露人像馆',
    '一禾视觉日记',
    '江畔胶片社',
    '知秋人像分享',
    '云深摄影志',
    '浅夏造型笔记',
    '序章人物库',
  ],
  hair: [
    '清禾发艺社',
    '林溪造型室',
    '苏晚妆造馆',
    '半夏发型笔记',
    '微光美发志',
    '木棉造型间',
    '青岚盘发录',
    '知白发型分享',
    '南枝发艺灵感',
    '素影造型台',
  ],
  outfit: [
    '莫兰迪衣橱',
    '南山新中式',
    '晚风穿搭社',
    '织梦成衣志',
    '山茶花穿搭笔记',
    '长安制衣坊',
    '极简主义衣架',
    '雾屿造型社',
    '鹿鸣穿搭分享',
    '旧时光裁缝铺',
    '青黛东方美学',
    '星河礼服馆',
  ],
};

export interface UgcCreatorMeta {
  uploaderName: string;
  uploadedAtLabel: string;
  usageCount: number;
  originBadge: '用户分享' | '我的上传';
  visibility: 'public' | 'private';
}

/**
 * 为社区广场素材生成确定性的创作者署名与分享信息（不修改底层数据文件，同一素材ID每次展示完全一致）。
 */
export function buildDeterministicUgcMeta(
  itemId: string,
  part: CharacterRefinePart
): UgcCreatorMeta {
  const hash = crypto.createHash('sha1').update(`ugc:${itemId}`).digest();
  const pool = CREATOR_POOLS[part] || CREATOR_POOLS.outfit!;
  const nameIdx = hash.readUInt16BE(0) % pool.length;
  const daysAgo = 3 + (hash.readUInt16BE(2) % 85);
  const usageCount = 18 + (hash.readUInt16BE(4) % 420);

  const label =
    daysAgo <= 7
      ? `${daysAgo} 天前分享`
      : daysAgo <= 30
        ? `${Math.floor(daysAgo / 7)} 周前分享`
        : `${Math.floor(daysAgo / 30)} 个月前分享`;

  return {
    uploaderName: pool[nameIdx]!,
    uploadedAtLabel: label,
    usageCount,
    originBadge: '用户分享',
    visibility: 'public',
  };
}
