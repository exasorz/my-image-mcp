import { z } from 'zod';

export const PROMPT_ASPECTS = [
  {
    key: 'subject',
    label: '主題（Subject）',
    description: '何を描くか',
    examples: ['黒猫', '未来の都市', '若い女性'],
  },
  {
    key: 'action_pose',
    label: '行動・状態（Action/Pose）',
    description: '何をしているか、どんな表情か',
    examples: ['本を読んでいる', '笑顔で走っている'],
  },
  {
    key: 'background',
    label: '背景・場所（Background）',
    description: 'どこにいるか',
    examples: ['雨の日のカフェ', '夕暮れの砂浜'],
  },
  {
    key: 'style',
    label: '画風・スタイル（Style）',
    description: 'どんなタッチか',
    examples: ['アニメ調', '油絵', '実写写真風', '3DCG'],
  },
  {
    key: 'composition',
    label: '構図・アングル（Composition）',
    description: 'カメラの位置や距離',
    examples: ['アップ', '全身', '俯瞰', 'ローアングル'],
  },
  {
    key: 'lighting_color',
    label: '照明・色調（Lighting/Color）',
    description: '光の当たり方や雰囲気',
    examples: ['逆光', 'ネオンライト', 'パステルカラー'],
  },
  {
    key: 'size',
    label: 'サイズ感（Size）',
    description: '縦横のサイズやアスペクト比',
    examples: ['1920x1080', 'FHD', '1024x1024', '16:9'],
  },
] as const;

export type PromptAspectKey = (typeof PROMPT_ASPECTS)[number]['key'];

const NO_AUTO_OMAKASE_NOTE = 'ユーザーが未指定の場合は必ず省略してください。AIが勝手に「おまかせ」を設定してはなりません（ユーザーが「おまかせ」と明示的に回答した場合のみ設定可）。';

export const guideImagePromptInputShape = {
  user_request: z.string().min(1).max(32_000).optional().describe('ユーザーからの元の画像作成指示や追加の要望。'),
  subject: z.string().max(1000).optional().describe(`主題（Subject）: 何を描くか（例：黒猫、未来の都市、若い女性）。${NO_AUTO_OMAKASE_NOTE}`),
  action_pose: z.string().max(1000).optional().describe(`行動・状態（Action/Pose）: 何をしているか、どんな表情か（例：本を読んでいる、笑顔で走っている）。${NO_AUTO_OMAKASE_NOTE}`),
  background: z.string().max(1000).optional().describe(`背景・場所（Background）: どこにいるか（例：雨の日のカフェ、夕暮れの砂浜）。${NO_AUTO_OMAKASE_NOTE}`),
  style: z.string().max(1000).optional().describe(`画風・スタイル（Style）: どんなタッチか（例：アニメ調、油絵、実写写真風、3DCG）。${NO_AUTO_OMAKASE_NOTE}`),
  composition: z.string().max(1000).optional().describe(`構図・アングル（Composition）: カメラの位置や距離（例：アップ、全身、俯瞰、ローアングル）。${NO_AUTO_OMAKASE_NOTE}`),
  lighting_color: z.string().max(1000).optional().describe(`照明・色調（Lighting/Color）: 光の当たり方や雰囲気（例：逆光、ネオンライト、パステルカラー）。${NO_AUTO_OMAKASE_NOTE}`),
  size: z.string().max(200).optional().describe(`サイズ感（Size）: 縦横のサイズ（例：1920x1080、FHD）。${NO_AUTO_OMAKASE_NOTE}`),
  user_confirmed_omakase: z.boolean().optional().describe('ユーザーが会話の中で「おまかせ」と明示的に回答した場合のみ true を指定してください。AIの判断で true にしてはいけません。'),
  approved: z.boolean().optional().describe('最終的なプロンプトについてユーザーから承認を得た場合は true。'),
};

export const guideImagePromptSchema = z.object(guideImagePromptInputShape).strict();
export type GuideImagePromptInput = z.infer<typeof guideImagePromptSchema>;

export interface MissingAspect {
  key: PromptAspectKey;
  label: string;
  description: string;
  examples: readonly string[];
}

export interface GuideImagePromptResult {
  status: 'needs_clarification' | 'resolve_omakase' | 'ready_for_approval' | 'approved';
  complete: boolean;
  user_request?: string;
  filled: Partial<Record<PromptAspectKey, string>>;
  omakase: Array<{ key: PromptAspectKey; label: string }>;
  missing: MissingAspect[];
  draft_prompt_ja?: string;
  instructions: string[];
}

const OMAKASE_PATTERN = /^(?:おまかせ|お任せ|まかせます|任せます|aiにおまかせ|aiにお任せ|omakase|auto|any)$/i;

export function isOmakaseValue(value: string): boolean {
  return OMAKASE_PATTERN.test(value.trim());
}

function formatDraftPromptJa(filled: Partial<Record<PromptAspectKey, string>>): string {
  const lines = PROMPT_ASPECTS.map(aspect => `${aspect.label}: ${filled[aspect.key] ?? '未指定'}`);
  return lines.join('\n');
}

export function guideImagePrompt(rawInput: unknown): GuideImagePromptResult {
  const input = guideImagePromptSchema.parse(rawInput);
  const filled: Partial<Record<PromptAspectKey, string>> = {};
  const omakase: Array<{ key: PromptAspectKey; label: string }> = [];
  const missing: MissingAspect[] = [];
  let rejectedAutoOmakase = false;

  for (const aspect of PROMPT_ASPECTS) {
    const raw = input[aspect.key];
    const trimmed = raw?.trim();
    if (!trimmed) {
      missing.push({
        key: aspect.key,
        label: aspect.label,
        description: aspect.description,
        examples: aspect.examples,
      });
    } else if (isOmakaseValue(trimmed)) {
      if (input.user_confirmed_omakase === true) {
        omakase.push({ key: aspect.key, label: aspect.label });
      } else {
        rejectedAutoOmakase = true;
        missing.push({
          key: aspect.key,
          label: aspect.label,
          description: aspect.description,
          examples: aspect.examples,
        });
      }
    } else {
      filled[aspect.key] = trimmed;
    }
  }

  const base = input.user_request ? { user_request: input.user_request.trim() } : {};

  if (missing.length > 0) {
    return {
      status: 'needs_clarification',
      complete: false,
      ...base,
      filled,
      omakase,
      missing,
      instructions: [
        ...(rejectedAutoOmakase
          ? ['「おまかせ」はユーザーが明示的に指定した場合のみ使用できます。AIが勝手に「おまかせ」を設定せず、以下の不足項目としてユーザーに確認してください。']
          : []),
        '不足している観点（missing）についてユーザーに問い合わせてください。',
        'AIで想像できる項目については、「『おまかせ』でいいですか？」と尋ねたり、「『XXXX』と『YYYYY』のどちらがいいですか？」のように具体的な選択肢を提案してください。',
        'ユーザーが実際に「おまかせ」と回答した観点にのみ "おまかせ" を設定し、user_confirmed_omakase: true を付けて本ツールを呼び出してください。',
        'ユーザーから回答を得たら、不明点がなくなるまで本ツール（guide_image_prompt）を繰り返し呼び出してください。',
      ],
    };
  }

  if (omakase.length > 0) {
    const labels = omakase.map(item => item.label).join('、');
    return {
      status: 'resolve_omakase',
      complete: false,
      ...base,
      filled,
      omakase,
      missing: [],
      instructions: [
        `ユーザーから「おまかせ」と指定された観点（${labels}）について、全体の内容から適した内容をAI側で推測して設定してください。`,
        '推測した値を各パラメータに設定して再度 guide_image_prompt を呼び出し、最終プロンプトを確定してください。',
      ],
    };
  }

  const draft_prompt_ja = formatDraftPromptJa(filled);

  if (input.approved) {
    return {
      status: 'approved',
      complete: true,
      ...base,
      filled,
      omakase: [],
      missing: [],
      draft_prompt_ja,
      instructions: [
        'ユーザーの承認が確認されました。',
        '最終的なプロンプトを英語に翻訳し、generate_image（または edit_image）に渡して画像を生成してください。',
        'サイズ感（size）が画像生成APIで直接サポートされない値（例: FHD, 1920x1080）の場合は、近いアスペクト比で生成した後に transform_image でリサイズすることも検討してください。',
      ],
    };
  }

  return {
    status: 'ready_for_approval',
    complete: true,
    ...base,
    filled,
    omakase: [],
    missing: [],
    draft_prompt_ja,
    instructions: [
      'すべての観点が揃いました。最終的なプロンプト内容をユーザーに応答して提示し、承認を得てください。',
      '修正要望があれば修正後の値で再度本ツールを呼び出してください。',
      'ユーザーの承認を得たら、最終プロンプトを英語に翻訳して generate_image（または edit_image）に渡してください（必要に応じて approved: true で本ツールを呼び出してから生成しても構いません）。',
    ],
  };
}
