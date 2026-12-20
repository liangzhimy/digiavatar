import type {
  CandidateGnm3dPoseSummary,
  PhotoShootPoseDiversityQa,
} from '../types.js';
import type { GnmPoseDeg } from './gnmWorkerClient.js';

export interface PoseDiversityInputItem {
  candidateId: string;
  detected: boolean;
  poseDeg?: GnmPoseDeg;
  tags?: string[];
  topOpenxr?: Array<{ index?: number; label: string; value: number }>;
}

const OPENXR_LABEL_CN: Array<[RegExp, string]> = [
  [/LIP_CORNER_PULLER|SMILE/i, '自然微笑'],
  [/JAW_DROP|MOUTH_OPEN/i, '露齿欢笑'],
  [/EYES_CLOSED|WINK|LID_TIGHTENER/i, '眯眼/眨眼'],
  [/BROW_RAISER/i, '挑眉惊喜'],
  [/BROW_LOWERER|FROWN/i, '微蹙清冷'],
  [/LIP_PUCKER|FUNNELER/i, '俏皮嘟嘴'],
  [/EYES_LOOK_LEFT|EYES_LOOK_RIGHT|LOOK_DOWN/i, '眼神避镜'],
];

function describeHeadPoseCn(pose: GnmPoseDeg): string {
  const yaw = Math.round(pose.yaw);
  const pitch = Math.round(pose.pitch);
  const absYaw = Math.abs(yaw);
  const absPitch = Math.abs(pitch);

  const yawText =
    absYaw <= 10
      ? '正脸平视'
      : absYaw <= 24
        ? `${yaw < 0 ? '左' : '右'}微侧 ${absYaw}°`
        : `${yaw < 0 ? '左' : '右'}侧颜 ${absYaw}°`;

  const pitchText =
    absPitch < 8 ? '' : pitch > 0 ? ` · 微俯 ${absPitch}°` : ` · 微仰 ${absPitch}°`;

  return `${yawText}${pitchText}`;
}

function describeTopExpressionCn(
  topOpenxr?: Array<{ label: string; value: number }>
): string | undefined {
  if (!Array.isArray(topOpenxr) || topOpenxr.length === 0) return undefined;
  const strong = topOpenxr.find((x) => typeof x.value === 'number' && x.value >= 0.25);
  if (!strong) return '松弛平静';
  for (const [re, cn] of OPENXR_LABEL_CN) {
    if (re.test(strong.label)) return cn;
  }
  return '自然微表情';
}

export function summarizeCandidateGnm3dPose(
  item: PoseDiversityInputItem,
  checkedAt = new Date().toISOString()
): CandidateGnm3dPoseSummary {
  if (!item.detected || !item.poseDeg) {
    return {
      detected: false,
      summary: '全身/远景或背影镜头，无需 3D 脸部角度干预',
      checkedAt,
    };
  }
  const poseText = describeHeadPoseCn(item.poseDeg);
  const exprText = describeTopExpressionCn(item.topOpenxr);
  return {
    detected: true,
    yawDeg: Number(item.poseDeg.yaw.toFixed(1)),
    pitchDeg: Number(item.poseDeg.pitch.toFixed(1)),
    rollDeg: Number(item.poseDeg.roll.toFixed(1)),
    tags: item.tags,
    topExpression: exprText,
    summary: exprText ? `${poseText} · ${exprText}` : poseText,
    checkedAt,
  };
}

/**
 * 评估整组写真的 3D 头姿与角度多样性：
 * 识别「全正脸 / 同角度套娃」并生成通俗中文黄牌建议（先展示原图，不静默重画）。
 */
export function evaluatePhotoShoot3dPoseDiversity(
  items: PoseDiversityInputItem[],
  checkedAt = new Date().toISOString()
): {
  candidateSummaries: Map<string, CandidateGnm3dPoseSummary>;
  groupQa: PhotoShootPoseDiversityQa | null;
} {
  const candidateSummaries = new Map<string, CandidateGnm3dPoseSummary>();
  for (const item of items) {
    candidateSummaries.set(item.candidateId, summarizeCandidateGnm3dPose(item, checkedAt));
  }

  const detectedItems = items.filter(
    (it): it is PoseDiversityInputItem & { poseDeg: GnmPoseDeg } =>
      Boolean(it.detected && it.poseDeg)
  );
  if (items.length < 2 || detectedItems.length < 2) {
    return { candidateSummaries, groupQa: null };
  }

  const yaws = detectedItems.map((d) => d.poseDeg.yaw);
  const pitches = detectedItems.map((d) => d.poseDeg.pitch);
  const yawSpreadDeg = Number((Math.max(...yaws) - Math.min(...yaws)).toFixed(1));
  const pitchSpreadDeg = Number((Math.max(...pitches) - Math.min(...pitches)).toFixed(1));

  const frontalClusterCount = detectedItems.filter(
    (d) => Math.abs(d.poseDeg.yaw) <= 12 && Math.abs(d.poseDeg.pitch) <= 10
  ).length;

  let similarAnglePairs = 0;
  for (let i = 0; i < detectedItems.length; i++) {
    for (let j = i + 1; j < detectedItems.length; j++) {
      const a = detectedItems[i]!.poseDeg;
      const b = detectedItems[j]!.poseDeg;
      if (Math.abs(a.yaw - b.yaw) <= 10 && Math.abs(a.pitch - b.pitch) <= 8) {
        similarAnglePairs += 1;
      }
    }
  }

  const isFrontalCloneRisk =
    (yawSpreadDeg < 14 && pitchSpreadDeg < 10) ||
    (detectedItems.length >= 3 && frontalClusterCount >= Math.ceil(detectedItems.length * 0.75)) ||
    (detectedItems.length === 2 && frontalClusterCount === 2 && similarAnglePairs >= 1);

  const groupQa: PhotoShootPoseDiversityQa = isFrontalCloneRisk
    ? {
        status: 'warning',
        detectedCount: detectedItems.length,
        totalCount: items.length,
        yawSpreadDeg,
        pitchSpreadDeg,
        frontalClusterCount,
        similarAnglePairs,
        isFrontalCloneRisk: true,
        summary: `3D 导演防雷提醒：本组 ${detectedItems.length} 张可检人像头姿偏正脸且角度较雷同（左右转角跨度仅 ${yawSpreadDeg}°），容易像“同角度套娃”`,
        suggestion: '建议点击「换角度续拍」补充侧颜、回眸与微俯视角的活人抓拍层次',
        checkedAt,
      }
    : {
        status: 'pass',
        detectedCount: detectedItems.length,
        totalCount: items.length,
        yawSpreadDeg,
        pitchSpreadDeg,
        frontalClusterCount,
        similarAnglePairs,
        isFrontalCloneRisk: false,
        summary: `3D 导演体检通过：本组 ${detectedItems.length} 张人像头姿层次丰富（左右转角跨度 ${yawSpreadDeg}°，俯仰跨度 ${pitchSpreadDeg}°）`,
        checkedAt,
      };

  return { candidateSummaries, groupQa };
}
