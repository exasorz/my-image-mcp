import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guideImagePrompt, isOmakaseValue, PROMPT_ASPECTS } from './promptGuide.ts';

test('returns needs_clarification when any of the 7 aspects are missing', () => {
  const result = guideImagePrompt({
    user_request: '雨の日の猫の絵を描いて',
    subject: '黒猫',
    background: '雨の日のカフェ',
  });

  assert.equal(result.status, 'needs_clarification');
  assert.equal(result.complete, false);
  assert.equal(result.user_request, '雨の日の猫の絵を描いて');
  assert.deepEqual(result.filled, {
    subject: '黒猫',
    background: '雨の日のカフェ',
  });
  assert.deepEqual(
    result.missing.map(item => item.key),
    ['action_pose', 'style', 'composition', 'lighting_color', 'size'],
  );
  assert.ok(result.instructions.some(line => line.includes('提案')));
  assert.ok(result.instructions.some(line => line.includes('おまかせ')));
});

test('treats whitespace-only values as missing', () => {
  const result = guideImagePrompt({ subject: '   ' });
  assert.equal(result.status, 'needs_clarification');
  assert.equal(result.missing.length, PROMPT_ASPECTS.length);
});

test('detects omakase values and requests AI resolution when no fields are missing', () => {
  assert.equal(isOmakaseValue('おまかせ'), true);
  assert.equal(isOmakaseValue(' お任せ '), true);
  assert.equal(isOmakaseValue('omakase'), true);
  assert.equal(isOmakaseValue('黒猫'), false);

  const result = guideImagePrompt({
    subject: '黒猫',
    action_pose: '丸くなって眠っている',
    background: '雨の日のカフェ',
    style: 'おまかせ',
    composition: 'お任せ',
    lighting_color: '暖色系の間接照明',
    size: '1920x1080',
  });

  assert.equal(result.status, 'resolve_omakase');
  assert.equal(result.complete, false);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(
    result.omakase.map(item => item.key),
    ['style', 'composition'],
  );
  assert.ok(result.instructions.some(line => line.includes('画風・スタイル') && line.includes('構図・アングル')));
});

test('returns ready_for_approval when all 7 aspects are filled and guides English translation', () => {
  const fullInput = {
    user_request: '雨の日の猫の絵',
    subject: '黒猫',
    action_pose: '窓辺で丸くなって眠っている',
    background: '雨の日のカフェの店内',
    style: '水彩画風',
    composition: 'やや寄りのバストアップ',
    lighting_color: '暖色系のランプと青い雨のコントラスト',
    size: '1920x1080',
  };

  const ready = guideImagePrompt(fullInput);
  assert.equal(ready.status, 'ready_for_approval');
  assert.equal(ready.complete, true);
  assert.deepEqual(ready.missing, []);
  assert.deepEqual(ready.omakase, []);
  assert.match(ready.draft_prompt_ja ?? '', /主題（Subject）: 黒猫/);
  assert.match(ready.draft_prompt_ja ?? '', /サイズ感（Size）: 1920x1080/);
  assert.ok(ready.instructions.some(line => line.includes('承認')));
  assert.ok(ready.instructions.some(line => line.includes('英語に翻訳')));

  const approved = guideImagePrompt({ ...fullInput, approved: true });
  assert.equal(approved.status, 'approved');
  assert.equal(approved.complete, true);
  assert.ok(approved.instructions.some(line => line.includes('英語に翻訳')));
});
