import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BillingService } from '../billing/billingStore.js';
import { createPersonaEntity, getEffectiveSettings, mutateStore } from '../store.js';
import { createAndGeneratePhotoShoot } from '../ip/photoShootService.js';
import { createIpPostFromPhotoShoot } from '../ip/ipPostService.js';
import { createFixedClock } from '../operation/clock.js';
import { createOperationDb } from '../operation/db.js';
import { saveOperationProfile } from '../operation/profileService.js';
import {
  listOperationJobs,
  OperationBackgroundRunner,
  startOperationRun,
} from '../operation/scheduler.js';
import { registerAutonomousPipelineHandlers } from '../operation/autonomousPipeline.js';
import {
  buildVerifiedWorkExportManifest,
  listOperationWorks,
  submitWorkReviewDecision,
  updateWorkWithNewRevision,
} from '../operation/reviewService.js';
import {
  generateOperationRunReport,
  sanitizeOperationPayloadForClient,
} from '../operation/reportService.js';
import { listActiveMemories } from '../operation/memoryService.js';
import type { OperationAiAdapter } from '../agents/operationAgents.js';

function createLinXiaomanSevenDayAdapter(): OperationAiAdapter {
  return {
    planSevenDayLife: async ({ dates }) => ({
      arcTitle: '冬季插画展配色与明信片筹备',
      days: [
        {
          localDate: dates[0]!.localDate, // 周一
          mood: '专注期待',
          energy: 82,
          weather: '晴',
          statusSummary: '确定冬季插画展主题并列下明信片筹备清单',
          events: [
            {
              tempKey: 'd1',
              startTime: '10:00',
              endTime: '12:00',
              title: '确定插画展主题与明信片计划',
              category: 'work',
              location: '居家画室',
              participants: ['林小满'],
              props: ['速写本'],
              actionSummary: '立项冬季插画展明信片系列，建立本周未完成目标',
              moodImpact: 5,
              energyImpact: -8,
              dependsOnTempKey: null,
            },
          ],
        },
        {
          localDate: dates[1]!.localDate, // 周二（第 1 篇）
          mood: '配色受阻但想破局',
          energy: 72,
          weather: '多云',
          statusSummary: '画稿配色遇到瓶颈，记录工作桌试色日记',
          events: [
            {
              tempKey: 'd2',
              startTime: '14:00',
              endTime: '16:30',
              title: '工作桌画稿配色受阻试色',
              category: 'work',
              location: '窗边工作桌',
              participants: ['林小满', '橘猫年糕'],
              props: ['水彩盘', '草稿纸', '手机支架'],
              actionSummary: '在工作桌反复调试主色调仍觉不够明快，决定去户外找自然配色',
              moodImpact: -4,
              energyImpact: -12,
              dependsOnTempKey: 'd1',
            },
          ],
        },
        {
          localDate: dates[2]!.localDate, // 周三（锁定休息）
          mood: '松弛回血',
          energy: 88,
          weather: '晴',
          statusSummary: '周三锁定休息，陪橘猫年糕晒太阳',
          events: [
            {
              tempKey: 'd3',
              startTime: '11:00',
              endTime: '13:00',
              title: '居家晒太阳撸猫休息',
              category: 'rest',
              location: '客厅阳台',
              participants: ['林小满', '橘猫年糕'],
              props: ['热麦茶'],
              actionSummary: '休息日不安排拍摄与创作任务，安心回血',
              moodImpact: 12,
              energyImpact: 16,
              dependsOnTempKey: null,
            },
          ],
        },
        {
          localDate: dates[3]!.localDate, // 周四（第 2 篇 · 花市混合相册）
          mood: '灵光乍现',
          energy: 84,
          weather: '晴',
          statusSummary: '与朋友阿梨逛花市收集鹅黄色小雏菊配色',
          events: [
            {
              tempKey: 'd4',
              startTime: '14:00',
              endTime: '16:30',
              title: '与朋友去花市收集小雏菊色彩',
              category: 'inspiration',
              location: '复兴路花市',
              participants: ['林小满', '朋友阿梨'],
              props: ['小雏菊花束', '米色外套'],
              actionSummary: '在花市挑选鹅黄色小雏菊并带回家插瓶，收获理想暖黄灵感',
              moodImpact: 10,
              energyImpact: -10,
              dependsOnTempKey: 'd2',
            },
          ],
        },
        {
          localDate: dates[4]!.localDate, // 周五（不创作，仅整理）
          mood: '安静落地',
          energy: 78,
          weather: '晴',
          statusSummary: '对照周四带回的小雏菊整理水彩配色卡',
          events: [
            {
              tempKey: 'd5',
              startTime: '10:30',
              endTime: '12:30',
              title: '整理周四小雏菊配色卡',
              category: 'work',
              location: '居家画室',
              participants: ['林小满'],
              props: ['小雏菊花束', '水彩色卡'],
              actionSummary: '延续周四花市灵感，把鹅黄与嫩绿落到水彩色卡上',
              moodImpact: 6,
              energyImpact: -8,
              dependsOnTempKey: 'd4',
            },
          ],
        },
        {
          localDate: dates[5]!.localDate, // 周六（试印）
          mood: '满怀期待',
          energy: 80,
          weather: '多云',
          statusSummary: '去印务店试印首批明信片并核对色彩',
          events: [
            {
              tempKey: 'd6',
              startTime: '15:00',
              endTime: '17:00',
              title: '试印明信片打样校色',
              category: 'errand',
              location: '街角快印店',
              participants: ['林小满'],
              props: ['明信片样张'],
              actionSummary: '拿到试印明信片并记录下一步微调方向',
              moodImpact: 8,
              energyImpact: -10,
              dependsOnTempKey: 'd5',
            },
          ],
        },
        {
          localDate: dates[6]!.localDate, // 周日（第 3 篇 · 展示成果）
          mood: '成就感满满',
          energy: 86,
          weather: '晴',
          statusSummary: '把小雏菊配色落到明信片成品上并总结本周进度',
          events: [
            {
              tempKey: 'd7',
              startTime: '14:00',
              endTime: '16:00',
              title: '展示小雏菊配色明信片成果',
              category: 'work',
              location: '窗边工作桌',
              participants: ['林小满', '橘猫年糕'],
              props: ['明信片成品', '小雏菊花束', '手机支架'],
              actionSummary: '回应周二配色困境与周四花市灵感，展示明信片成品并留出下周装裱目标',
              moodImpact: 12,
              energyImpact: -6,
              dependsOnTempKey: 'd6',
            },
          ],
        },
      ],
    }),
    planDailyTopics: async ({ localDate, events }) => {
      // 仅周二(12-22)、周四(12-24)、周日(12-27)创作 3 篇；周一/周五/周六记录生活但不强行出图
      const createDays = new Set(['2026-12-22', '2026-12-24', '2026-12-27']);
      if (!createDays.has(localDate)) {
        return {
          shouldCreate: false,
          skipReason: `${localDate} 处于筹备推进期，专注生活与创作积累，留待关键节点成稿`,
          candidates: [],
        };
      }
      const ev = events[0]!;
      const sigMap: Record<string, string> = {
        '2026-12-22': 'desk_diary_mix',
        '2026-12-24': 'flower_market_mixed_story',
        '2026-12-27': 'postcard_showcase_mix',
      };
      return {
        shouldCreate: true,
        skipReason: '',
        candidates: [
          {
            candidateKey: 'c1',
            eventId: ev.id,
            pillar: '插画进度',
            angle: `${ev.title} · 故事相册记录`,
            title:
              localDate === '2026-12-22'
                ? '周二画稿卡色日记：把画桌翻了个遍'
                : localDate === '2026-12-24'
                  ? '周四去花市偷一束鹅黄色回来'
                  : '把周四的小雏菊装进了明信片里',
            cameraSignature: sigMap[localDate] || 'daily_mix',
            layoutMode: 'life_album',
            rationale: `承接「${ev.title}」，推进冬季插画展主线`,
            scores: { personaFit: 9, audienceValue: 9, storyContinuity: 10, visualDiversity: 9, budgetEfficiency: 9 },
            riskFlags: [],
          },
          {
            candidateKey: 'c2',
            eventId: ev.id,
            pillar: '配色灵感',
            angle: `${ev.title} · 极简配色笔记`,
            title: `${localDate} 配色小笔记`,
            cameraSignature: 'flatlay_card',
            layoutMode: 'knowledge_card',
            rationale: '备用知识卡角度',
            scores: { personaFit: 8, audienceValue: 8, storyContinuity: 8, visualDiversity: 8, budgetEfficiency: 8 },
            riskFlags: [],
          },
          {
            candidateKey: 'c3',
            eventId: ev.id,
            pillar: '日常碎片',
            angle: `${ev.title} · 情绪随记`,
            title: `${localDate} 生活碎片记录`,
            cameraSignature: 'fragment_only',
            layoutMode: 'life_album',
            rationale: '备用碎片角度',
            scores: { personaFit: 7, audienceValue: 7, storyContinuity: 7, visualDiversity: 7, budgetEfficiency: 8 },
            riskFlags: [],
          },
        ],
      };
    },
    planMixedAlbumShots: async ({ contentPlan, event }) => {
      if (contentPlan.localDate === '2026-12-24') {
        // 周四花市 6 张（12 单位 = 6 镜 × 2 单位）：玄关镜自拍 + 花市入口空镜 + 朋友拍挑花 + 手拿小雏菊第一视角 + 抱花自然抓拍 + 花瓶静物
        return {
          albumTitle: '复兴路花市寻色相册',
          directorSummary: '镜自拍出门 → 花市入口空镜 → 朋友他拍挑花 → 手部第一视角 → 抱花抓拍 → 花瓶静物',
          sharedOutfit: '米色羊毛外套配深灰围巾',
          sharedLighting: '冬日下午自然散射光',
          shots: [
            {
              shotId: 'thu_s1',
              methodId: 'mirror_selfie',
              photoStyle: 'natural',
              shotTitle: '出门前玄关镜自拍',
              cameraOwner: 'self',
              device: '手机后置对镜',
              distance: '中距离',
              angle: '平视',
              framing: '半身',
              action: '玄关镜前理衣领准备出发',
              expression: '轻快微笑',
              outfit: '米色羊毛外套配深灰围巾',
              location: '居家玄关镜前',
              lighting: '玄关暖光',
              subject: '林小满对镜自拍',
              requiresPerson: true,
              requiresFaceLock: true,
              assetIds: [],
              narrativeRole: 'opening',
              required: true,
              sceneDetail: '出门前手持手机在玄关镜前记录米色外套穿搭',
            },
            {
              shotId: 'thu_s2',
              methodId: 'empty_environment',
              photoStyle: 'natural',
              shotTitle: '花市入口环境空镜',
              cameraOwner: 'none',
              device: '手机后置',
              distance: '中远景',
              angle: '平视',
              framing: '全景',
              action: '环境定场',
              expression: '',
              outfit: '',
              location: '复兴路花市入口',
              lighting: '暖阳斜射玻璃棚',
              subject: '鲜花摊位通道与暖阳',
              requiresPerson: false,
              requiresFaceLock: false,
              assetIds: [],
              narrativeRole: 'process',
              required: true,
              sceneDetail: '完全无人物的花市入口鲜花摊位空镜',
            },
            {
              shotId: 'thu_s3',
              methodId: 'friend_candid',
              photoStyle: 'natural',
              shotTitle: '朋友拍挑花瞬间',
              cameraOwner: 'friend',
              device: '手机后置',
              distance: '中距离',
              angle: '侧拍',
              framing: '半身',
              action: '低头挑选鹅黄色小雏菊',
              expression: '专注欣喜',
              outfit: '米色羊毛外套配深灰围巾',
              location: '花市鲜花摊位',
              lighting: '自然散射光',
              subject: '林小满在花摊挑花',
              requiresPerson: true,
              requiresFaceLock: true,
              assetIds: [],
              narrativeRole: 'climax',
              required: true,
              sceneDetail: '朋友阿梨自然抓拍林小满弯腰挑选小雏菊',
            },
            {
              shotId: 'thu_s4',
              methodId: 'hand_pov',
              photoStyle: 'natural',
              shotTitle: '手拿小雏菊第一视角',
              cameraOwner: 'self',
              device: '手机后置',
              distance: '近距离',
              angle: '微俯拍',
              framing: '特写',
              action: '手捧牛皮纸小雏菊',
              expression: '',
              outfit: '',
              location: '花市林荫道',
              lighting: '冬日树影暖阳',
              subject: '手持鹅黄色小雏菊花束',
              requiresPerson: false,
              requiresFaceLock: false,
              assetIds: [],
              narrativeRole: 'detail',
              required: true,
              sceneDetail: '第一人称手部视角捧着小雏菊花束',
            },
            {
              shotId: 'thu_s5',
              methodId: 'natural_candid',
              photoStyle: 'natural',
              shotTitle: '抱花自然抓拍',
              cameraOwner: 'friend',
              device: '手机后置',
              distance: '中景',
              angle: '微侧平视',
              framing: '半身',
              action: '抱着花束走在街头回望',
              expression: '松弛笑意',
              outfit: '米色羊毛外套配深灰围巾',
              location: '复兴路街角',
              lighting: '午后暖阳逆光发丝',
              subject: '林小满抱花街角抓拍',
              requiresPerson: true,
              requiresFaceLock: true,
              assetIds: [],
              narrativeRole: 'climax',
              required: false,
              sceneDetail: '朋友随手抓拍抱着小雏菊走出花市的自然瞬间',
            },
            {
              shotId: 'thu_s6',
              methodId: 'still_life',
              photoStyle: 'natural',
              shotTitle: '回家花瓶静物',
              cameraOwner: 'none',
              device: '手机后置',
              distance: '近中景',
              angle: '微俯拍',
              framing: '静物中景',
              action: '花瓶静置窗边',
              expression: '',
              outfit: '',
              location: '窗边画桌',
              lighting: '傍晚室内暖光',
              subject: '玻璃花瓶中的小雏菊与水彩本',
              requiresPerson: false,
              requiresFaceLock: false,
              assetIds: [],
              narrativeRole: 'closing',
              required: true,
              sceneDetail: '回到家把小雏菊插进玻璃花瓶，放在画桌旁记录颜色',
            },
          ],
        };
      }

      // 周二 & 周日各 6 张（12 单位 = 6 镜 × 2 单位），确保总计 3 篇 × 12 = 36 单位
      const isTue = contentPlan.localDate === '2026-12-22';
      return {
        albumTitle: isTue ? '周二画桌卡色日记' : '周日明信片成果相册',
        directorSummary: isTue
          ? '支架拍摄试色状态 + 颜料局部特写 + 橘猫趴桌 + 手部调色'
          : '窗边支架自拍 + 明信片与花瓶同框 + 橘猫年糕低视角 + 细节特写',
        sharedOutfit: isTue ? '燕麦色软糯针织开衫' : '米色针织毛衣配格纹围裙',
        sharedLighting: '窗边柔和自然光',
        shots: [
          {
            shotId: `${contentPlan.localDate}_s1`,
            methodId: 'phone_stand_shot',
            photoStyle: 'natural',
            shotTitle: isTue ? '工作桌试色半身' : '展示明信片成品',
            cameraOwner: 'tripod',
            device: '手机支架后置',
            distance: '中距离',
            angle: '微侧平视',
            framing: '半身',
            action: isTue ? '托腮看水彩草稿' : '举起明信片对窗光细看',
            expression: isTue ? '认真思考' : '舒展微笑',
            outfit: isTue ? '燕麦色软糯针织开衫' : '米色针织毛衣配格纹围裙',
            location: event.location,
            lighting: '窗边自然光',
            subject: '林小满在工作桌',
            requiresPerson: true,
            requiresFaceLock: true,
            assetIds: [],
            narrativeRole: 'opening',
            required: true,
            sceneDetail: isTue ? '在窗边工作桌前对着试色纸沉思' : '在窗边举起刚印好的小雏菊配色明信片',
          },
          {
            shotId: `${contentPlan.localDate}_s2`,
            methodId: 'hand_pov',
            photoStyle: 'natural',
            shotTitle: isTue ? '手握画笔试色视角' : '手持明信片色卡对照',
            cameraOwner: 'self',
            device: '手机后置',
            distance: '近距离',
            angle: '俯拍',
            framing: '特写',
            action: '手部动作记录',
            expression: '',
            outfit: '',
            location: event.location,
            lighting: '柔和自然光',
            subject: isTue ? '画笔与水彩试色纸' : '明信片与水彩色卡',
            requiresPerson: false,
            requiresFaceLock: false,
            assetIds: [],
            narrativeRole: 'process',
            required: true,
            sceneDetail: isTue ? '第一人称俯拍调色盘与偏灰的试色纸' : '第一人称对照周四小雏菊色卡与明信片成品',
          },
          {
            shotId: `${contentPlan.localDate}_s3`,
            methodId: 'detail_closeup',
            photoStyle: 'natural',
            shotTitle: isTue ? '水彩草稿纹理特写' : '明信片纸张肌理特写',
            cameraOwner: 'none',
            device: '手机后置',
            distance: '微距',
            angle: '俯拍',
            framing: '局部特写',
            action: '细节特写',
            expression: '',
            outfit: '',
            location: event.location,
            lighting: '侧窗自然光',
            subject: isTue ? '画稿与颜料管' : '鹅黄色明信片纹理',
            requiresPerson: false,
            requiresFaceLock: false,
            assetIds: [],
            narrativeRole: 'detail',
            required: true,
            sceneDetail: isTue ? '水彩草稿上叠加了五层仍偏暗的试色笔触' : '特种棉纸明信片上温润的鹅黄与嫩绿显色细节',
          },
          {
            shotId: `${contentPlan.localDate}_s4`,
            methodId: 'pet_photo',
            photoStyle: 'natural',
            shotTitle: '橘猫年糕趴在画桌旁',
            cameraOwner: 'none',
            device: '手机后置',
            distance: '近中景',
            angle: '低视角',
            framing: '中景',
            action: '猫咪安静趴卧',
            expression: '',
            outfit: '',
            location: event.location,
            lighting: '暖光窗影',
            subject: '橘猫年糕',
            requiresPerson: false,
            requiresFaceLock: false,
            assetIds: [],
            narrativeRole: 'detail',
            required: false,
            sceneDetail: '橘猫年糕蜷在画桌一角晒太阳陪伴',
          },
          {
            shotId: `${contentPlan.localDate}_s5`,
            methodId: 'front_selfie',
            photoStyle: 'natural',
            shotTitle: isTue ? '画完后的松弛自拍' : '周日收尾自拍',
            cameraOwner: 'self',
            device: '手机前置',
            distance: '近景',
            angle: '平视',
            framing: '半身',
            action: '靠在椅背随手自拍',
            expression: '自然微笑',
            outfit: isTue ? '燕麦色软糯针织开衫' : '米色针织毛衣配格纹围裙',
            location: event.location,
            lighting: '傍晚柔和光',
            subject: '林小满',
            requiresPerson: true,
            requiresFaceLock: true,
            assetIds: [],
            narrativeRole: 'climax',
            required: false,
            sceneDetail: '结束今日工作后的自然前置自拍',
          },
          {
            shotId: `${contentPlan.localDate}_s6`,
            methodId: 'still_life',
            photoStyle: 'natural',
            shotTitle: isTue ? '画桌傍晚空景' : '明信片与花瓶同框静物',
            cameraOwner: 'none',
            device: '手机后置',
            distance: '中景',
            angle: '微俯拍',
            framing: '静物全景',
            action: '静物收尾',
            expression: '',
            outfit: '',
            location: event.location,
            lighting: '傍晚室内暖光',
            subject: isTue ? '收拾一半的画桌' : '明信片成品与小雏菊花瓶',
            requiresPerson: false,
            requiresFaceLock: false,
            assetIds: [],
            narrativeRole: 'closing',
            required: true,
            sceneDetail: isTue ? '天色暗下来后的工作桌与未完成草稿' : '周日把明信片摆在周四带回的小雏菊花瓶旁，下周继续装裱筹备',
          },
        ],
      };
    },
    planGroundedPost: async ({ contentPlan, event, profile }) => ({
      title: contentPlan.title,
      titleOptions: [contentPlan.title, `${contentPlan.localDate} 插画日记`],
      body:
        contentPlan.localDate === '2026-12-27'
          ? `回看周二画稿卡色时的纠结，幸好周四和阿梨去花市带回这束小雏菊。把鹅黄色落到今天的明信片成品上，记在配色本里，下周继续完成插画展装裱。`
          : `记录 ${event.localDate} 的「${event.title}」：${event.actionSummary}，记在配色本里。`,
      hashtags: ['虚拟插画师日常', '配色灵感', '插画展筹备', 'AI虚拟日常'],
      spokenScript: `大家好，我是虚拟插画师林小满，今天分享${contentPlan.title}。`,
      slideCaptions: ['封面瞬间', '过程记录', '细节观察', '灵感捕捉', '日常氛围', '收尾定格'],
      disclosureText: profile.personaExtension.disclosureText,
    }),
  };
}

async function runSevenDayT01Simulation() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'avator-t01-replay-'));
  const db = createOperationDb(path.join(dir, 'operations.db'));
  const billing = new BillingService(path.join(dir, 'billing.json'));
  const storePath = path.join(dir, 'store.json');
  billing.mutate((d) => {
    d.users[0]!.creditsRemaining = 500;
  });

  const persona = createPersonaEntity({
    name: '林小满',
    tagline: '上海虚拟插画师 · 用颜色记录生活',
    roleBadge: '虚拟插画师',
    initialImageUrl: '/media/linxiaoman-face.png',
    profile: {
      ipStrategy: {
        identitySource: 'virtual_ip',
        bioOneLiner: '上海插画师 · 橘猫年糕室友',
        niche: '插画与色彩生活美学',
        targetAudience: '喜欢插画与慢生活的年轻创作者',
        voiceTone: '温暖真诚、关注色彩细节',
        catchphrases: ['记在配色本里'],
        contentPillars: ['插画进度', '配色灵感', '日常碎片'],
        primaryPlatforms: ['xiaohongshu'],
        forbiddenWords: ['全网第一'],
      },
    },
  });
  mutateStore((s) => {
    s.personas = [persona];
  }, storePath);

  const clock = createFixedClock('2026-12-21T01:00:00.000Z'); // 上海 2026-12-21 09:00 周一
  const profile = saveOperationProfile(
    db,
    {
      ownerUserId: 'user-default',
      persona,
      autonomyMode: 'flexible_daily',
      timezone: 'Asia/Shanghai',
      wakeTimeLocal: '09:00',
      postsPerWeek: 3,
      maxPostsPerDay: 1,
      restWeekdays: [3], // 周三锁定休息
      budget: { perPostUnits: 20, dailyUnits: 25, monthlyUnits: 100 },
      personaExtension: {
        city: '上海',
        occupation: '独立插画师',
        currentGoal: '准备冬季插画展明信片系列',
        companionSummary: '橘猫年糕、朋友阿梨',
        disclosureText: '本内容由虚拟插画师林小满 AI 自主创作，属虚构生活企划',
      },
      lockedFields: ['occupation', 'companionSummary', 'disclosureText'],
    },
    clock
  );

  const { run } = startOperationRun(db, {
    ownerUserId: 'user-default',
    persona,
    profileRevision: profile.revision,
    startLocalDate: '2026-12-21',
    durationDays: 7,
    randomSeed: 20261221,
    clock,
  });

  const runner = new OperationBackgroundRunner(db, clock);
  let imgSeq = 0;
  registerAutonomousPipelineHandlers(runner, {
    db,
    billing,
    clock,
    customStorePath: storePath,
    settingsOverride: getEffectiveSettings({ openaiApiKey: 'sk-test-secret-key-1234567890', enableVisionQa: true }),
    aiAdapter: createLinXiaomanSevenDayAdapter(),
    shootDeps: {
      unitCostPerShot: 2, // 每篇 6 张 × 2 = 12 单位，3 篇共 36 单位，月余额 64（严格对齐 T01 口径！）
      planPromptFn: async ({ customPromptNote }) => ({
        directorSummary: '真实感摄影',
        imagePrompt: `PROMPT:${customPromptNote}`,
      }),
      generateImageFn: async ({ aspectRatio }) => ({
        imageUrl: `/media/t01-photo-${++imgSeq}.png`,
        modelLabel: 'mock-image',
        aspectRatio,
      }),
      runQaFn: async () => ({
        status: 'pass',
        summary: '自然可信',
        issues: [],
        checkedAt: clock.now().toISOString(),
        rubricSource: 'ip-photo-qa',
      }),
    },
  });

  // 逐日推进时钟模拟 7 个自然日无人值守自主运行（零人工提示词、零手动按钮）
  for (let day = 0; day < 7; day++) {
    await runner.drainAll(30);
    clock.advanceDays(1);
  }

  const report = generateOperationRunReport(db, billing, {
    ownerUserId: 'user-default',
    personaId: persona.id,
    runId: run.id,
  });

  return { dir, db, billing, storePath, persona, profile, run, clock, report };
}

test('T01 + T13：七天完整无人值守仿真双次确定性回放 + 第七天审核/单镜退回/导出 + 脱敏双向追溯报告', async () => {
  const sim1 = await runSevenDayT01Simulation();
  const sim2 = await runSevenDayT01Simulation();

  try {
    // 1. 核对 T01 第七天全部硬指标
    const r1 = sim1.report;
    assert.equal(r1.summary.dailyStateCount, 7, '必须有连续 7 天生活状态');
    assert.equal(r1.summary.worksCount, 3, '7 天应产出 3 篇完整作品');
    assert.equal(r1.summary.pendingReviewWorksCount, 3, '7 天不操作时 3 篇全部留在待审核箱');
    assert.equal(r1.summary.autoPublishedCount, 0, '首版严禁任何自动公开发布');
    assert.equal(r1.summary.totalSettledUnits, 36, '模拟 3 篇 × 12 单位 = 36');
    assert.equal(r1.summary.monthlyBudgetRemaining, 64, '月额度 100 - 36 = 64');
    assert.equal(r1.summary.totalReservedUnits, 0, '无悬挂预留');
    assert.ok(
      r1.summary.distinctPhotographyMethods.length >= 4,
      `整周应覆盖至少 4 种摄影方式，实际：${r1.summary.distinctPhotographyMethods.join(',')}`
    );

    // 核对每篇 4-6 张照片、周四混合相册含自拍+他拍+无人画面、周日引用周二和周四
    for (const wt of r1.worksTrace) {
      assert.ok(
        wt.orderedCandidateIds.length >= 4 && wt.orderedCandidateIds.length <= 6,
        `每篇应为 4–6 张照片，实际 ${wt.orderedCandidateIds.length}`
      );
      assert.ok(wt.planId && wt.eventId && wt.shootId && wt.postId, '必须可双向追溯');
    }
    const thuWorkTrace = r1.worksTrace.find((w) => w.localDate === '2026-12-24')!;
    assert.ok(thuWorkTrace.photographyMethods.includes('mirror_selfie'));
    assert.ok(thuWorkTrace.photographyMethods.includes('friend_candid'));
    assert.ok(thuWorkTrace.photographyMethods.includes('empty_environment'));

    // 核对长期记忆可查询到周四小雏菊
    const daisyMems = listActiveMemories(sim1.db, {
      ownerUserId: 'user-default',
      personaId: sim1.persona.id,
      query: '小雏菊',
    });
    assert.ok(daisyMems.length >= 1, '周四小雏菊应已沉淀进长期记忆');

    // 2. 双次干净数据库回放：去除随机 ID 后，日期、费用、摄影方式和作品标题顺序完全一致！
    const normalize = (rep: typeof r1) => ({
      summary: rep.summary,
      works: rep.worksTrace.map((w) => ({
        localDate: w.localDate,
        title: w.title,
        photoCount: w.orderedCandidateIds.length,
        methods: w.photographyMethods,
        settledUnits: w.settledUnits,
      })),
    });
    assert.deepEqual(normalize(sim1.report), normalize(sim2.report), '两次固定回放结果必须完全确定一致');

    // 3. T13：报告脱敏检查（零密钥、零私有提示词）
    const reportJson = JSON.stringify(sim1.report);
    assert.equal(reportJson.includes('sk-test-secret'), false, '报告严禁泄露 API Key');
    assert.equal(reportJson.includes('PROMPT:'), false, '报告严禁泄露底层生图提示词');

    const sanitizeCheck = sanitizeOperationPayloadForClient({
      apiKey: 'sk-1234567890abcdef',
      directorPrompt: 'secret prompt',
      safeField: 'Bearer abcdefghijklmnop',
    });
    assert.equal('apiKey' in sanitizeCheck, false);
    assert.equal('directorPrompt' in sanitizeCheck, false);
    assert.equal((sanitizeCheck as any).safeField, 'Bearer [REDACTED]');

    // 4. 第七天结束后人工操作：批准第 1 篇并导出、单镜退回第 2 篇产生 v2、第 3 篇不受影响
    const works = listOperationWorks(sim1.db, {
      ownerUserId: 'user-default',
      personaId: sim1.persona.id,
    }).sort((a, b) => a.work.localDate.localeCompare(b.work.localDate));
    const [w1, w2, w3] = works;
    assert.ok(w1 && w2 && w3);

    // 批准第 1 篇并导出清单
    await submitWorkReviewDecision(sim1.db, sim1.billing, {
      ownerUserId: 'user-default',
      persona: sim1.persona,
      profile: sim1.profile,
      workId: w1.work.id,
      expectedRevision: 1,
      decision: 'approve',
      clock: sim1.clock,
    });
    const manifest = buildVerifiedWorkExportManifest(sim1.db, {
      ownerUserId: 'user-default',
      personaId: sim1.persona.id,
      workId: w1.work.id,
      clock: sim1.clock,
    });
    assert.equal(manifest.revision, 1);
    assert.equal(manifest.files.length, 6);
    assert.ok(manifest.copyText.includes('虚拟插画师林小满'));

    // 单镜退回第 2 篇（只重做 thu_s3），产生 v2
    const rejectRes = await submitWorkReviewDecision(
      sim1.db,
      sim1.billing,
      {
        ownerUserId: 'user-default',
        persona: sim1.persona,
        profile: sim1.profile,
        workId: w2.work.id,
        expectedRevision: 1,
        decision: 'reject_shot',
        targetShotId: 'thu_s3',
        reason: '挑花角度略侧，重拍单镜',
        clock: sim1.clock,
      },
      {
        customStorePath: sim1.storePath,
        settingsOverride: getEffectiveSettings({ openaiApiKey: 'test-key', enableVisionQa: false }),
        unitCostPerShot: 2,
        planPromptFn: async () => ({ directorSummary: 'd', imagePrompt: 'p' }),
        generateImageFn: async ({ aspectRatio }) => ({
          imageUrl: '/media/t01-reshot-thu-s3.png',
          modelLabel: 'mock',
          aspectRatio,
        }),
      }
    );
    assert.equal(rejectRes.work.latestRevision, 2);
    assert.equal(rejectRes.revision.snapshot.slides.some((s) => s.imageUrl === '/media/t01-reshot-thu-s3.png'), true);

    // 第 3 篇未受任何影响
    const w3Latest = listOperationWorks(sim1.db, {
      ownerUserId: 'user-default',
      personaId: sim1.persona.id,
    }).find((x) => x.work.id === w3.work.id)!;
    assert.equal(w3Latest.work.status, 'pending_review');
    assert.equal(w3Latest.work.latestRevision, 1);
  } finally {
    sim1.db.close();
    sim2.db.close();
    fs.rmSync(sim1.dir, { recursive: true, force: true });
    fs.rmSync(sim2.dir, { recursive: true, force: true });
  }
});

test('T10 + T11 + T02 + T14：改图撤销原批准阻断旧版导出、缺标识/缺授权/虚假背书禁批准、跨账号隔离、手动流程零干扰', async () => {
  const sim = await runSevenDayT01Simulation();
  try {
    const works = listOperationWorks(sim.db, {
      ownerUserId: 'user-default',
      personaId: sim.persona.id,
    });
    const target = works[0]!;

    // 1. T02：跨账号无法读取其他用户的作品与运行报告
    const otherUserWorks = listOperationWorks(sim.db, {
      ownerUserId: 'user-other-stranger',
      personaId: sim.persona.id,
    });
    assert.equal(otherUserWorks.length, 0, '其他账号严禁读取本账号数字人的自主作品');
    assert.throws(() =>
      generateOperationRunReport(sim.db, sim.billing, {
        ownerUserId: 'user-other-stranger',
        personaId: sim.persona.id,
        runId: sim.run.id,
      })
    );

    // 2. T10：先批准 v1 -> 修改图片生成 v2（原批准自动撤销）-> 尝试导出旧版 v1 必须被阻止！
    await submitWorkReviewDecision(sim.db, sim.billing, {
      ownerUserId: 'user-default',
      persona: sim.persona,
      profile: sim.profile,
      workId: target.work.id,
      expectedRevision: 1,
      decision: 'approve',
      clock: sim.clock,
    });

    const swapped = updateWorkWithNewRevision(sim.db, {
      ownerUserId: 'user-default',
      personaId: sim.persona.id,
      workId: target.work.id,
      slides: target.latestRevisionData!.snapshot.slides.map((s, idx) =>
        idx === 0 ? { ...s, imageUrl: '/media/manual-swapped-cover.png' } : s
      ),
      changeNote: '替换封面图',
      customStorePath: sim.storePath,
      clock: sim.clock,
    });
    assert.equal(swapped.approvalRevoked, true, '修改已批准作品图片必须自动撤销原批准');
    assert.equal(swapped.work.approvedRevision, null);
    assert.equal(swapped.work.status, 'pending_review');

    assert.throws(
      () =>
        buildVerifiedWorkExportManifest(sim.db, {
          ownerUserId: 'user-default',
          personaId: sim.persona.id,
          workId: target.work.id,
          requestedRevision: 1,
          clock: sim.clock,
        }),
      /尚未获得有效批准|禁止导出/
    );

    // 3. T11：缺标识、缺授权、出现虚假消费/功效背书 -> 标出问题位置与修正动作，禁止批准！
    const badUpdate = updateWorkWithNewRevision(sim.db, {
      ownerUserId: 'user-default',
      personaId: sim.persona.id,
      workId: target.work.id,
      disclosureText: '',
      authorizationOk: false,
      body: '本人亲访探店亲测有效，100%有效必买！',
      customStorePath: sim.storePath,
      clock: sim.clock,
    });
    const mustFixes = badUpdate.revision.issues.filter((i) => i.level === 'must_fix');
    assert.ok(mustFixes.some((i) => i.category === 'disclosure'), '必须标出缺标识问题');
    assert.ok(mustFixes.some((i) => i.category === 'authorization'), '必须标出缺授权问题');
    assert.ok(mustFixes.some((i) => i.category === 'compliance'), '必须标出虚假消费背书问题');

    await assert.rejects(
      () =>
        submitWorkReviewDecision(sim.db, sim.billing, {
          ownerUserId: 'user-default',
          persona: sim.persona,
          profile: sim.profile,
          workId: target.work.id,
          expectedRevision: badUpdate.work.latestRevision,
          decision: 'approve',
          clock: sim.clock,
        }),
      /禁止批准/
    );

    // 4. T14：对未开启自主运营的新角色执行原有手动写真 + 手动转图文，零自主任务产生，原流程完全不受影响
    const manualPersona = createPersonaEntity({
      name: '手动角色乙',
      initialImageUrl: '/media/manual-b-face.png',
    });
    mutateStore((s) => {
      s.personas.push(manualPersona);
    }, sim.storePath);

    const manualShoot = await createAndGeneratePhotoShoot(
      {
        personaId: manualPersona.id,
        customPromptNote: '午后书房静读',
        batchCount: 2,
      },
      {
        customStorePath: sim.storePath,
        settingsOverride: getEffectiveSettings({ openaiApiKey: 'test-key', enableVisionQa: false }),
        planMultiShotFn: async () => ({
          seriesTitle: '书房静读',
          directorSummary: '手动拍摄',
          shots: [
            { id: 'ms1', shotTitle: '静读1', shotType: '半身', sceneDetail: '书房', poseAndMood: '自然', imagePrompt: 'p1' },
            { id: 'ms2', shotTitle: '静读2', shotType: '特写', sceneDetail: '书桌', poseAndMood: '自然', imagePrompt: 'p2' },
          ],
        }),
        generateImageFn: async ({ aspectRatio }) => ({
          imageUrl: `/media/manual-${Math.random().toString(36).slice(2, 6)}.png`,
          modelLabel: 'mock',
          aspectRatio,
        }),
      }
    );
    const manualPost = await createIpPostFromPhotoShoot(
      { shootId: manualShoot.shoot.id },
      {
        customStorePath: sim.storePath,
        settingsOverride: getEffectiveSettings({ openaiApiKey: 'test-key', enableVisionQa: false }),
        planPostFn: async () => ({
          title: '手动转图文测试',
          titleOptions: ['手动转图文测试'],
          body: '原手动流程正常运作',
          hashtags: ['日常'],
          spokenScript: '',
          slides: [
            {
              id: 'msl1',
              index: 0,
              role: 'cover',
              visualBrief: '1',
              generationStatus: 'idle',
              overlayTemplate: 'xhs-bold',
              overlayTheme: 'obsidian-gold',
              overlayPosition: 'top',
              overlayBadge: '',
              overlayHeadline: '',
              overlaySubline: '',
              overlayFontScale: 1,
            },
            {
              id: 'msl2',
              index: 1,
              role: 'scene',
              visualBrief: '2',
              generationStatus: 'idle',
              overlayTemplate: 'minimal-card',
              overlayTheme: 'warm-ivory',
              overlayPosition: 'bottom',
              overlayBadge: '',
              overlayHeadline: '',
              overlaySubline: '',
              overlayFontScale: 1,
            },
          ],
        }),
      }
    );

    assert.equal(manualPost.slides.length, 2);
    assert.equal(
      listOperationJobs(sim.db, { ownerUserId: 'user-default', personaId: manualPersona.id }).length,
      0,
      '未开启自主运营的角色绝不能产生任何自主后台任务'
    );
  } finally {
    sim.db.close();
    fs.rmSync(sim.dir, { recursive: true, force: true });
  }
});
