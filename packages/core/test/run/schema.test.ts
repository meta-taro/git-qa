import { describe, expect, it } from 'vitest';

import {
  AI_RESULTS,
  CASE_RESULTS,
  HUMAN_RESULTS,
  RUN_SCHEMA,
  validateRun,
} from '../../src/index.js';
import { validRun } from '../../src/testing/index.js';

const expectValid = (run: unknown): void => {
  const result = validateRun(run);
  expect(result.errors).toEqual([]);
  expect(result.valid).toBe(true);
};

const expectInvalid = (run: unknown, match: RegExp): void => {
  const result = validateRun(run);
  expect(result.valid).toBe(false);
  expect(result.errors.join('\n')).toMatch(match);
};

describe('run.json のスキーマ', () => {
  it('スキーマがファイルとして存在し、機械で検証できる形になっている', () => {
    expect(RUN_SCHEMA.$id).toContain('run');
    expect(RUN_SCHEMA.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
  });

  it('一通り埋まった実行が通る', () => {
    expectValid(validRun());
  });

  it('スキーマ版が違えば落ちる', () => {
    // 版が無いと、後から形を変えたときに古い run.json を読み違える。
    const run = { ...validRun(), schemaVersion: 'git-qa/run/v0' };
    expectInvalid(run, /schemaVersion/);
  });

  it('知らないキーが混ざっていたら落ちる', () => {
    // 綴り違いを黙って捨てると、「書いたのに残っていない」が起きる。
    const run = { ...validRun(), reslut: 'VERIFIED' };
    expectInvalid(run, /reslut/);
  });

  it('人が撮って残した絵（humanShots）が通り、知らない欄は落ちる（C138）', () => {
    // **実機で踏んだ。**host の検査は通ったのに、最終の保存でスキーマが新しい欄を知らず落ちていた。
    const run = validRun();
    run.cases[0]!.humanShots = [
      { at: '2026-12-17T01:18:00.000Z', shot: { state: 'saved', file: 'case-001/human-1.webp' } },
      { at: '2026-12-17T01:18:05.000Z', shot: { state: 'failed', reason: '端末が居ない' } },
    ];
    expectValid(run);
    const odd = validRun();
    odd.cases[0]!.humanShots = [
      { at: 'x', shot: { state: 'saved', file: 'a' }, memo: 'あ' } as never,
    ];
    expectInvalid(odd, /memo/);
  });

  it('語彙にない結果は落ちる', () => {
    const run = validRun();
    run.cases[0]!.result = 'PASS' as never;
    expectInvalid(run, /result/);
  });
});

describe('run.json — VERIFIED と AUTO_PASS を別の値として出す（C1）', () => {
  it('VERIFIED には、名前を置いた人が要る', () => {
    const run = validRun();
    delete run.cases[0]!.verifiedBy;
    expectInvalid(run, /verifiedBy/);
  });

  it('AUTO_PASS に人の名前は付かない', () => {
    // 「誰も見ていない」ことの記録なので、名前が付いた時点で嘘になる。
    const run = validRun();
    delete run.cases[0]!.humanResult;
    run.cases[0]!.result = 'AUTO_PASS';
    expectInvalid(run, /verifiedBy/);
  });

  it('同じ実行の中に VERIFIED と AUTO_PASS が並んで出せる', () => {
    const run = validRun();
    const verified = run.cases[0]!;
    run.cases.push({
      no: 2,
      title: 'メモを保存できる',
      startedAt: '2026-08-17T14:46:00.000Z',
      finishedAt: '2026-08-17T14:46:20.000Z',
      aiResult: 'PASS',
      result: 'AUTO_PASS',
      steps: [],
      recording: { state: 'recorded', file: 'video.mp4', durationMs: 20000 },
    });
    expectValid(run);
    expect(verified.result).toBe('VERIFIED');
    expect(run.cases[1]?.result).toBe('AUTO_PASS');
  });
});

describe('run.json — 録画したかどうかを残す（C11）', () => {
  it('録画は実行開始時の設定として残る（モードには紐づかない）', () => {
    const run = validRun();
    run.mode = 'manual';
    run.recording = { requested: false };
    run.cases[0]!.recording = { state: 'not_requested' };
    expectValid(run);
  });

  it('動画が無いとき、録画オフと録画失敗が別の値として出る', () => {
    const off = validRun();
    off.recording = { requested: false };
    off.cases[0]!.recording = { state: 'not_requested' };
    expectValid(off);

    const failed = validRun();
    failed.cases[0]!.recording = { state: 'failed', reason: 'scrcpy が途中で落ちた' };
    expectValid(failed);

    expect(off.cases[0]?.recording.state).not.toBe(failed.cases[0]?.recording.state);
  });

  it('録画に失敗したのに理由が無ければ落ちる', () => {
    // 理由の無い「動画なし」は、後から証跡として読めない。
    const run = validRun();
    run.cases[0]!.recording = { state: 'failed' } as never;
    expectInvalid(run, /reason/);
  });

  it('アダプタが録画に対応していない場合も理由付きで残る', () => {
    const run = validRun();
    run.cases[0]!.recording = { state: 'unsupported', reason: 'このアダプタは録画に対応しない' };
    expectValid(run);
  });

  it('録画の記録そのものが無い行は落ちる', () => {
    // 「書き忘れ」と「録画しなかった」を区別できなくなる。
    const run = validRun();
    delete (run.cases[0] as { recording?: unknown }).recording;
    expectInvalid(run, /recording/);
  });
});

describe('run.json — 何を検証したかを残す', () => {
  it('対象のビルドが分からない実行は落ちる', () => {
    // どのビルドを見たか分からない検証結果は、後から使えない。
    const run = validRun();
    delete (run.target as { build?: unknown }).build;
    expectInvalid(run, /build/);
  });

  it('読んだシートのハッシュを残す（実行後にシートが変わったら分かるように）', () => {
    const run = validRun();
    run.sheet.sha256 = 'not-a-hash';
    expectInvalid(run, /sha256/);
  });

  it('ケースの合否とは別に Finding を残せる', () => {
    const run = validRun();
    run.findings.push({
      id: 'F-001',
      title: '保存直後に一覧の並びが一瞬入れ替わる',
      severity: 'low',
      foundAt: '2026-08-17T14:46:10.000Z',
      caseNo: 2,
    });
    expectValid(run);
  });
});

describe('TS の語彙と JSON Schema の語彙がずれていない', () => {
  const enumOf = (pointer: string[]): unknown => {
    let node: unknown = RUN_SCHEMA;
    for (const key of pointer) {
      node = (node as Record<string, unknown>)[key];
    }
    return node;
  };

  it('result / aiResult / humanResult の候補が一致する', () => {
    const caseSchema = ['$defs', 'case', 'properties'];
    expect(enumOf([...caseSchema, 'result', 'enum'])).toEqual(CASE_RESULTS);
    expect(enumOf([...caseSchema, 'aiResult', 'enum'])).toEqual(AI_RESULTS);
    expect(enumOf([...caseSchema, 'humanResult', 'enum'])).toEqual(HUMAN_RESULTS);
  });
});

describe('人が触った操作（humanActions）', () => {
  /**
   * **いまの証跡は AI の足跡しか持っていない。**AI が判断保留にして止まった後、
   * 人が自分で触って確かめた過程が残らない。**「本当に見たのか」が読めない。**
   */
  it('人が触った操作を残せる', () => {
    const run = validRun();
    run.cases[0] = {
      ...run.cases[0]!,
      humanActions: [
        { at: '2026-08-17T14:45:40.000Z', kind: 'tap', to: { x: 540, y: 1200 } },
        {
          at: '2026-08-17T14:45:42.000Z',
          kind: 'swipe',
          from: { x: 540, y: 2000 },
          to: { x: 540, y: 400 },
        },
      ],
    };

    expect(validateRun(run).valid).toBe(true);
  });

  it('知らない種類の操作は通さない', () => {
    const run = validRun();
    run.cases[0] = {
      ...run.cases[0]!,
      humanActions: [{ at: '2026-08-17T14:45:40.000Z', kind: 'ピンチ' } as never],
    };

    expect(validateRun(run).valid).toBe(false);
  });

  it('時刻の無い操作は通さない（いつ触ったかが読めないと証跡にならない）', () => {
    const run = validRun();
    run.cases[0] = {
      ...run.cases[0]!,
      humanActions: [{ kind: 'tap' } as never],
    };

    expect(validateRun(run).valid).toBe(false);
  });
});

/**
 * **判定を出した道具の版**（2026-09-18）。
 *
 * 証跡は「誰が・いつ・何を見て判定したか」を残すのに、
 * **それを出した道具の版だけが残っていなかった。**
 * 版が残らないと、**直っているはずの不具合が直っていない**という話が噛み合わない
 * （実際、試験導入先で「beta.8 で直した」が効いていない場面があった）。
 */
describe('runner（判定を出した道具）', () => {
  it('道具の名前と版を残せる', () => {
    expectValid({ ...validRun(), runner: { name: 'git-qa', version: 'v0.2.0-beta.12' } });
  });

  it('古い証跡には無いので、無くても通る', () => {
    expectValid(validRun());
  });

  it('版だけ・名前だけは受け取らない（片方では、どの道具か決まらない）', () => {
    expectInvalid({ ...validRun(), runner: { version: 'v0.2.0-beta.12' } }, /name/);
    expectInvalid({ ...validRun(), runner: { name: 'git-qa' } }, /version/);
  });
});

/**
 * **どのプロファイルで見たか**（外部レビュー meta-taro/git-qa#35）。
 *
 * まっさら・用意されたもの・**その人の私物**は、同じ結果でも意味が違う。
 * 「その権限の人には見えた」でしかないのか、**私物の環境を触ったのか**が
 * 読む人に分からないと、証跡として弱い。
 */
describe('target.profile（どのプロファイルで見たか）', () => {
  const withProfile = (profile: string): unknown => {
    const run = validRun();
    return { ...run, target: { ...run.target, profile } };
  };

  it('まっさら・用意されたもの・普段使いの私物を分けて残せる', () => {
    expectValid(withProfile('fresh'));
    expectValid(withProfile('provided'));
    expectValid(withProfile('personal'));
  });

  it('知らない言葉は受け取らない（当て推量で「まっさら」と書かない）', () => {
    expectInvalid(withProfile('たぶんまっさら'), /profile/);
  });

  it('古い証跡には無いので、無くても通る', () => {
    expectValid(validRun());
  });
});

/**
 * **iPhone / iPad**（2026-09-19・人の指示）。
 *
 * Android と同様に、iPhone / iPad も検証録画できる必要がある。
 *
 * **Android と同じ語彙に混ぜない。**触れ方が違う（押す口が無い・署名が要る）ので、
 * **証跡を読む人が「Android と同じように操作した」と読んではいけない。**
 */
describe('target.kind に ios が在る', () => {
  it('ios を受け取る', () => {
    const run = validRun();
    expectValid({ ...run, target: { ...run.target, kind: 'ios' } });
  });

  it('知らない相手は受け取らない', () => {
    const run = validRun();
    expectInvalid({ ...run, target: { ...run.target, kind: 'ipados' } }, /kind/);
  });
});

/**
 * **ページの表示領域の大きさ**（2026-11-26・C122）。
 *
 * スマホ幅で見た崩れは、**どの幅で見たか**が証跡に無いと復元できない。
 */
describe('target.viewport（どの大きさで見たか）', () => {
  const withViewport = (viewport: unknown): unknown => {
    const run = validRun();
    return { ...run, target: { ...run.target, viewport } };
  };

  it('幅と高さを残せる', () => {
    expectValid(withViewport({ width: 390, height: 844 }));
  });

  it('片方だけ・0・小数は受け取らない', () => {
    expectInvalid(withViewport({ width: 390 }), /height/);
    expectInvalid(withViewport({ width: 0, height: 844 }), /width/);
    expectInvalid(withViewport({ width: 390.5, height: 844 }), /width/);
  });

  it('古い証跡には無いので、無くても通る', () => {
    expectValid(validRun());
  });
});
