import type {
  CharacterRefinePart,
  PersonaEntity,
  PersonaVariant,
  RefineReferenceAttachment,
} from '../types.js';
import { isFaceLockVariant } from '../skills/characterStandard.js';
import { hasConfiguredBodyProfile } from '../bodyProfile.js';

export type RefineSlotRole =
  | 'face_lock_master'
  | 'self_base'
  | 'blend_face_a'
  | 'blend_face_b'
  | 'external_outfit'
  | 'external_hair'
  | 'external_face'
  | 'external_body'
  | 'external_pose'
  | 'external_general';

export type FaceBlendRatioMode = 'balanced' | 'keep_more' | 'new_more';

export type RefFaceCropMode = 'studio_headshot' | 'external_face';

export interface PlannedRefSlot {
  index: number;
  name: string;
  imageUrl: string;
  role: RefineSlotRole;
  cropRightFace: boolean;
  faceCropMode?: RefFaceCropMode;
  descriptionForLlm: string;
}

export interface CompositionPlanResult {
  slots: PlannedRefSlot[];
  refSlotDescriptions: string[];
  genRefUrls: string[];
  cropRightFaceUrls: Set<string>;
  faceCropModes: Map<string, RefFaceCropMode>;
  hasFaceLockSlot: boolean;
  hasSelfBaseSlot: boolean;
  isFullOutfitSwap: boolean;
  isHairSwap: boolean;
  isBodyAdjust: boolean;
  isPoseSwap: boolean;
  isFaceBlend: boolean;
  faceBlendRatio?: FaceBlendRatioMode;
  inputFidelity: 'high' | 'low';
}

const DISCARD_SELF_BASE_RE =
  /完全重做|抛弃原图|不要参考原图|不参考原图|从零重新生成|从零生成|重头生成|彻底推翻|\b(?:discard\s+original|start\s+from\s+scratch)\b/i;

const FULL_OUTFIT_SWAP_RE =
  /(?:上下装|全套|整套|全身|这套|该套)?(?:服饰|服装|穿搭|衣服|礼服|西装|婚服|连衣裙|长裙|套装|旗袍|汉服|古装|睡衣|制服)[^。；;\n]{0,12}(?:替换|更换|换成|改为|改成|换为|参考)|(?:替换|更换|换上|换成|换一套|换一身|换套|换件)[^。；;\n]{0,12}(?:服饰|服装|穿搭|衣服|礼服|西装|婚服|连衣裙|外套|套装)|(?:^|[，,。；;\s])(?:换装|换服装|换衣服|换穿搭)(?:$|[，,。；;\s])|\b(?:swap|replace|change)\s+(?:the\s+|her\s+|his\s+)?(?:outfit|costume|clothes|dress|suit)\b/i;

const KEEP_OUTFIT_RE =
  /(?:衣服|服装|服饰|穿搭)(?:不要?变|别变|不变|别换|保持不变|保持原样)|(?:只|仅)(?:换|改)(?:一下|一个)?(?:发型|头发|发色|刘海|眼睛|眼神|脸型|脸|头)/i;

const HAIR_SWAP_RE =
  /(?:发型|头发|刘海|发色)[^。；;\n]{0,10}(?:替换|更换|换成|改为|改成|换为|参考)|(?:换|改)[^。；;\n]{0,10}(?:发型|头发|短发|长发|卷发|直发|盘发|马尾|背头|碎盖|狼尾)|\b(?:change|swap|replace)\s+(?:her\s+|his\s+|the\s+)?(?:hair|hairstyle)\b/i;

const FACE_BLEND_RE =
  /融脸|双脸融合|两张脸融合|面部融合|脸部融合|融合这两张脸|融合参考图|\b(?:face\s*blend|blend\s+faces?|merge\s+faces?|dual[\s-]face)\b/i;

const FACE_BLEND_NEW_MORE_RE =
  /以参考脸为主|30%\s*当前|70%\s*参考|偏参考|(?<!\d)3\s*[:：]\s*7(?!\d)/i;

const FACE_BLEND_KEEP_MORE_RE =
  /以当前人物面孔为主|70%\s*当前|30%\s*参考|偏当前|(?<!\d)7\s*[:：]\s*3(?!\d)/i;

export function detectFaceBlendRatioMode(instruction: string): FaceBlendRatioMode {
  const clean = (instruction || '').trim();
  if (FACE_BLEND_NEW_MORE_RE.test(clean)) return 'new_more';
  if (FACE_BLEND_KEEP_MORE_RE.test(clean)) return 'keep_more';
  return 'balanced';
}

const FACE_SWAP_RE =
  /(?:换脸|换头|替换脸|替换头|换张脸|换个头|换掉脸|脸型|五官|骨相|头部)[^。；;\n]{0,16}(?:替换|更换|参考|改为|换成|造型)|^(?:换脸|换头)[：:\s]/i;

const BODY_ADJUST_RE =
  /身材|体型|身形|头身比|身高|娇小|高挑|丰满|丰腴|上围|胸(?:围|部|再|更大|更丰满|大一点|小一点|挺)|腰臀|臀(?:部|线|围|更饱满|翘|大一点)|屁股|梨形|沙漏|蜜桃臀|薄肌|宽肩|显瘦|微胖|曲线|修身显身材|体态|\b(?:body\s*proportion|hourglass|curvy|bust|hip|glute|petite|slender|athletic)\b/i;

const POSE_SWAP_RE =
  /(?:换(?:个|一个)?姿势|换动作|改姿势|按参考姿势|姿势参考|摆拍姿势)|\b(?:change|swap|replace|apply)\s+(?:the\s+|her\s+|his\s+)?pose\b/i;

function inferRoleFromAttachment(
  att: RefineReferenceAttachment
): RefineSlotRole {
  if (att.source === 'face_lock') return 'face_lock_master';
  if (att.source === 'self_base') return 'self_base';
  const part: CharacterRefinePart | undefined = att.partHint;
  if (part === 'outfit') return 'external_outfit';
  if (part === 'hair') return 'external_hair';
  if (part === 'body') return 'external_body';
  if (part === 'pose') return 'external_pose';
  if (part === 'face' || part === 'eyes') return 'external_face';

  const imgUrl = (att.imageUrl || '').trim();
  if (imgUrl.startsWith('/poses/')) return 'external_pose';

  const n = (att.name || '').toLowerCase();
  if (/姿势|动作|站姿|坐姿|回眸|pose|mannequin/i.test(n)) return 'external_pose';
  if (/发型|盘发|马尾|卷发|短发|长发|刘海|hair/i.test(n)) return 'external_hair';
  if (/身材|体型|体态|身形|body/i.test(n)) return 'external_body';
  if (/穿搭|礼服|服装|衣服|西装|裙|外套|套装|outfit|dress|suit/i.test(n)) {
    return 'external_outfit';
  }
  if (/肖像|大头|锁脸|脸|五官|portrait|face/i.test(n)) return 'external_face';
  return 'external_general';
}

export function resolveFaceLockImageForPersona(
  persona: PersonaEntity
): { imageUrl: string; isPortraitMaster: boolean } | null {
  const faceVar =
    persona.variants.find((v) => v.id === persona.faceLockVariantId) ||
    persona.variants.find((v) => isFaceLockVariant(v));
  const faceImg =
    faceVar?.committedImageUrl || faceVar?.candidates[0]?.imageUrl;
  if (faceImg) {
    return {
      imageUrl: faceImg,
      isPortraitMaster: faceVar?.aspectRatio === '3:4',
    };
  }
  return null;
}

/**
 * 人物精修多参考图正交槽位编排器：
 * - 生成/修改 16:9 造型时，若人设已有 3:4 锁脸母版且本轮非显式换脸，自动置于 <Picture 1> 锁死五官；
 * - 整套换装时自动丢弃旧三视图底图（保留 3:4 锁脸母版 + 外部服装图），根治旧衣服残留；
 * - 单纯换发型/局部微调时保留当前造型底图，防止衣服走样。
 */
export function buildCompositionPlan(params: {
  persona: PersonaEntity;
  variant: PersonaVariant;
  directorInstruction: string;
  attachments?: RefineReferenceAttachment[];
  baseCandidateImageUrl?: string;
  discardSelfBase?: boolean;
}): CompositionPlanResult {
  const text = (params.directorInstruction || '').trim();
  const isFaceVar = isFaceLockVariant(params.variant);
  const incoming = params.attachments || [];

  const hasExplicitDiscard =
    Boolean(params.discardSelfBase) || DISCARD_SELF_BASE_RE.test(text);

  const externalAttachments = incoming.filter(
    (a) => a.source !== 'face_lock' && a.source !== 'self_base'
  );
  const categorizedExternals = externalAttachments.map((att) => ({
    att,
    role: inferRoleFromAttachment(att),
  }));

  const hasExternalOutfit = categorizedExternals.some(
    (x) => x.role === 'external_outfit'
  );
  const hasExternalHair = categorizedExternals.some(
    (x) => x.role === 'external_hair'
  );
  const hasExternalFace = categorizedExternals.some(
    (x) => x.role === 'external_face'
  );
  const hasExternalBody = categorizedExternals.some(
    (x) => x.role === 'external_body'
  );
  const hasExternalPose = categorizedExternals.some(
    (x) => x.role === 'external_pose'
  );

  const keepOutfit = KEEP_OUTFIT_RE.test(text);
  const isFaceBlend = FACE_BLEND_RE.test(text);
  const isPoseSwap = !isFaceBlend && (hasExternalPose || POSE_SWAP_RE.test(text));
  const isFullOutfitSwap =
    !isFaceVar &&
    !isFaceBlend &&
    !isPoseSwap &&
    !keepOutfit &&
    (hasExternalOutfit || FULL_OUTFIT_SWAP_RE.test(text));
  const isHairSwap = !isFaceBlend && (hasExternalHair || HAIR_SWAP_RE.test(text));
  const isBodyAdjust =
    !isFaceVar && !isFaceBlend && (hasExternalBody || BODY_ADJUST_RE.test(text));
  const isFaceSwap = !isFaceBlend && hasExternalFace && FACE_SWAP_RE.test(text);

  const slots: PlannedRefSlot[] = [];
  const seenUrls = new Set<string>();
  const cropRightFaceUrls = new Set<string>();
  const faceCropModes = new Map<string, RefFaceCropMode>();

  const pushSlot = (
    item: Omit<PlannedRefSlot, 'index'>
  ) => {
    const cleanUrl = (item.imageUrl || '').trim();
    if (!cleanUrl || seenUrls.has(cleanUrl)) return;
    seenUrls.add(cleanUrl);
    const index = slots.length + 1;
    if (item.cropRightFace) {
      cropRightFaceUrls.add(cleanUrl);
    }
    if (item.faceCropMode) {
      faceCropModes.set(cleanUrl, item.faceCropMode);
    }
    slots.push({
      ...item,
      index,
      descriptionForLlm: item.descriptionForLlm.replace(/\{IDX\}/g, String(index)),
    });
  };

  // ==================== 专用融脸模式（0-LLM 等尺紧裁双脸直通 + 全新高清重绘破底图锁） ====================
  if (isFaceBlend) {
    const ratioMode = detectFaceBlendRatioMode(text);
    const faceLock = resolveFaceLockImageForPersona(params.persona);
    const currentFaceUrl =
      (isFaceVar
        ? params.baseCandidateImageUrl ||
          params.variant.committedImageUrl ||
          params.variant.candidates[0]?.imageUrl
        : undefined) ||
      faceLock?.imageUrl ||
      params.baseCandidateImageUrl ||
      params.variant.committedImageUrl ||
      params.variant.candidates[0]?.imageUrl;

    const currentFaceNeedsCrop = Boolean(
      currentFaceUrl &&
        !isFaceVar &&
        (!faceLock || !faceLock.isPortraitMaster)
    );

    const pushCurrentFace = () => {
      if (!currentFaceUrl) return;
      pushSlot({
        name: `${params.persona.name} · 当前人物脸部`,
        imageUrl: currentFaceUrl,
        role: 'blend_face_a',
        cropRightFace: currentFaceNeedsCrop,
        faceCropMode: 'studio_headshot',
        descriptionForLlm:
          '- <Picture {IDX}>：融脸来源 A（当前人物面部基准）——仅提取五官骨相与气质特征，严禁直接在原图像素上叠绘修改，必须从零全新高清重绘',
      });
    };

    const pushExternalFaces = () => {
      for (const { att } of categorizedExternals) {
        pushSlot({
          name: att.name,
          imageUrl: att.imageUrl,
          role: 'blend_face_b',
          cropRightFace: false,
          faceCropMode: 'external_face',
          descriptionForLlm: `- <Picture {IDX}>：融脸来源 B（融合参考脸：${att.name}）——与来源 A 融合骨相五官生成全新面孔，仅提取面部特征，必须全新高清渲染出图`,
        });
      }
    };

    // 3:7 偏参考脸时将外部参考脸提前到 <Picture 1>，顺应生图模型对首图更强的主体权重
    if (ratioMode === 'new_more' && categorizedExternals.length > 0) {
      pushExternalFaces();
      pushCurrentFace();
    } else {
      pushCurrentFace();
      pushExternalFaces();
    }

    return {
      slots,
      refSlotDescriptions: slots.map((s) => s.descriptionForLlm),
      genRefUrls: slots.map((s) => s.imageUrl),
      cropRightFaceUrls,
      faceCropModes,
      hasFaceLockSlot: false,
      hasSelfBaseSlot: false,
      isFullOutfitSwap: false,
      isHairSwap: false,
      isBodyAdjust: false,
      isPoseSwap: false,
      isFaceBlend: true,
      faceBlendRatio: ratioMode,
      // 融脸严格使用 low 保真度 + 紧裁双脸全新渲染，防止生图模型锁死旧底图像素
      inputFidelity: 'low',
    };
  }

  // 1) 锁脸母版优先占 <Picture 1>（非换脸、非正在生成锁脸母版自身）
  if (!isFaceVar && !isFaceSwap) {
    const faceLock = resolveFaceLockImageForPersona(params.persona);
    if (faceLock) {
      pushSlot({
        name: `${params.persona.name} · 3:4 锁脸母版`,
        imageUrl: faceLock.imageUrl,
        role: 'face_lock_master',
        cropRightFace: !faceLock.isPortraitMaster,
        descriptionForLlm:
          '- <Picture {IDX}>：该人设唯一锁脸正面母版（唯一面部五官、骨相、肤色与眼神身份基准；不照搬其单人素领构图）',
      });
    }
  }

  // 2) 当前造型底图（若不是整套换装且未显式抛弃原图）
  const activeSelfBase =
    params.baseCandidateImageUrl ||
    params.variant.committedImageUrl ||
    params.variant.candidates[0]?.imageUrl;

  const shouldIncludeSelfBase =
    Boolean(activeSelfBase) &&
    !hasExplicitDiscard &&
    (!isFullOutfitSwap || keepOutfit);

  if (shouldIncludeSelfBase && activeSelfBase) {
    pushSlot({
      name: `${params.variant.variantLabel}（当前底图）`,
      imageUrl: activeSelfBase,
      role: 'self_base',
      cropRightFace: false,
      descriptionForLlm: isPoseSwap
        ? '- <Picture {IDX}>：当前造型历史底图（严格保留该角色当前服装款式、面料配色、配饰与发型，仅按参考姿势图重新摆出全新身体姿态与拍摄视角，严禁锁死旧站姿）'
        : isBodyAdjust
          ? '- <Picture {IDX}>：当前造型历史底图（仅延续原版服饰款式与配色，必须按本轮新身材比例要求同步重塑正/侧/背三列身形与胸腰臀体量，严禁锁死旧底图体型）'
          : isHairSwap
            ? '- <Picture {IDX}>：当前造型历史底图（保持原版服饰款式、配色、体态与面部五官不变，仅替换发型与发丝）'
            : '- <Picture {IDX}>：当前造型历史底图（作为局部微调基线，保留未提及区域不变）',
    });
  }

  const hasFaceLockSlot = slots.some((s) => s.role === 'face_lock_master');
  const hasSelfBaseSlot = slots.some((s) => s.role === 'self_base');
  const hasBodyLock = hasConfiguredBodyProfile(params.persona.profile.bodyProfile);

  // 3) 外部参考图（造型库素材 / 本地上传）
  for (const { att, role } of categorizedExternals) {
    const descMap: Record<RefineSlotRole, string> = {
      external_outfit: hasBodyLock
        ? `- <Picture {IDX}>：目标服装穿搭参考图（${att.name}）——仅提取整套上下装剪裁、面料、配色与鞋履，严禁照搬原模特脸部、偏瘦或异样身材比例与背景（服装穿着后必须完整保留本角色已设定的身材比例与曲线体量）`
        : `- <Picture {IDX}>：目标服装穿搭参考图（${att.name}）——仅提取整套上下装剪裁、面料、配色与鞋履，严禁照搬原模特脸部、身材比例与背景`,
      external_hair: `- <Picture {IDX}>：目标发型参考图（${att.name}）——仅提取发型结构、发长、刘海、发色与卷度，严禁改变人物五官骨相与服饰`,
      external_face: `- <Picture {IDX}>：目标人物五官/骨相参考图（${att.name}）——提取面部比例、骨相轮廓与气质神态`,
      external_body: `- <Picture {IDX}>：目标身材体态参考图（${att.name}）——仅提取身高比例、骨架宽窄、胸腰臀体量与轮廓曲线，严禁借用该图人物脸部、发型、服装与背景`,
      external_pose: `- <Picture {IDX}>：白底无脸姿势参考图（${att.name}）——仅严格提取该图的身体骨架、四肢姿态、手势落点、头肩朝向与拍摄视角，彻底丢弃其灰模材质、无脸头部与纯白人偶质感`,
      external_general:
        !isFaceVar && hasFaceLockSlot && !hasSelfBaseSlot
          ? `- <Picture {IDX}>：用户附带造型参考图（${att.name}）——作为服装穿搭、配饰发型与整体风格参考来全新生成标准定妆照，严禁照搬该参考图原人物面部五官或生活照构图`
          : `- <Picture {IDX}>：用户附带参考图（${att.name}）——按用户指令提取所需视觉特征`,
      face_lock_master: `- <Picture {IDX}>：锁脸母版参考图（${att.name}）`,
      self_base: `- <Picture {IDX}>：当前底图（${att.name}）`,
      blend_face_a: `- <Picture {IDX}>：融脸来源 A（${att.name}）`,
      blend_face_b: `- <Picture {IDX}>：融脸来源 B（${att.name}）`,
    };
    pushSlot({
      name: att.name,
      imageUrl: att.imageUrl,
      role,
      cropRightFace: false,
      descriptionForLlm: descMap[role],
    });
  }

  return {
    slots,
    refSlotDescriptions: slots.map((s) => s.descriptionForLlm),
    genRefUrls: slots.map((s) => s.imageUrl),
    cropRightFaceUrls,
    faceCropModes,
    hasFaceLockSlot,
    hasSelfBaseSlot,
    isFullOutfitSwap,
    isHairSwap,
    isBodyAdjust,
    isPoseSwap,
    isFaceBlend: false,
    inputFidelity:
      (isBodyAdjust || isPoseSwap) && hasSelfBaseSlot
        ? 'low'
        : hasFaceLockSlot || hasSelfBaseSlot
          ? 'high'
          : 'low',
  };
}
