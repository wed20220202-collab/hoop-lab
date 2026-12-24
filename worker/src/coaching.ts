import { z } from 'zod'
import { coachFacts } from '../../src/coachFacts'
import { feedbackSchema, type CoachInput, type Feedback } from '../../src/coachSchema'
import { modes } from '../../src/features/pose/math'

type Drill = Feedback['recommendedDrills'][number]
type Topic = { label: string; reading: string; explanation: string; action: string }

// The model can select a menu and write a short teaching point, but it cannot
// set the measured observation, the number of repetitions or an angle target.
const drill = (name: string, description: string, repetitions = '3回', duration = '約1分'): Drill => ({
  name,
  description,
  repetitions,
  duration,
})
const repeat = drill(
  '同じ場面の撮り比べ',
  'カメラを固定し、普段の構えを撮ろう。いったん力を抜いてから構え直し、同じタイミングで映像を止めて見比べよう。',
  '2回',
)
const shadow = drill(
  'ボールなしのシュート動作',
  'いつもの構えから、膝を伸ばして腕を送り出すところまでをゆっくりなぞろう。毎回、楽に動ける速さで試そう。',
)
const form = drill(
  'フォローの確認',
  'ボールを持たずにシュートの動きをして、手を送り出したところで短く止まろう。腕の形を映像で見返そう。',
)
const menus: Record<CoachInput['mode'], Drill[]> = {
  shot: [shadow, form, repeat],
  free: [
    drill(
      'フリースローの準備',
      'ラインを決めて毎回同じ位置に立とう。ひと呼吸おいてからいつものリズムでシュート動作をなぞろう。',
    ),
    shadow,
    repeat,
  ],
  defense: [
    drill(
      '一歩スライドして静止',
      '周囲の空きを確認して守備の構えを作ろう。横に小さく一歩動いて止まり、元の位置へ戻ろう。反対側でも試そう。',
      '左右各2回',
    ),
    drill(
      '守備の構え直し',
      '楽に立った姿勢から、守備の構えを作って短く止まろう。両足で床を感じながら立ち直り、ゆっくり繰り返そう。',
    ),
    repeat,
  ],
  dribble: [
    drill(
      'その場でゆっくりドリブル',
      '足を動かさずに、楽な高さでゆっくりボールをつこう。途中で手を替えてみよう。',
      '左右各10秒',
      '約30秒',
    ),
    drill(
      'ドリブルからストップ',
      'その場でボールをゆっくりついたら、両手で受けて止まろう。受ける前と後の構えを見返そう。',
    ),
    repeat,
  ],
  jump: [
    drill(
      '踏み切り前の構え',
      '跳ばずに、楽な範囲でゆっくり膝を曲げて構え、立ち上がろう。構えた場面を同じ位置から撮ろう。',
    ),
    drill(
      '止まる姿勢の確認',
      '両足を床につけたまま、浅くしゃがんで短く止まり、ゆっくり戻ろう。止まった場面を映像で確認しよう。',
    ),
    repeat,
  ],
}
export const prompt = `あなたは学生バスケットボール選手を指導する親しみやすいコーチです。初心者にも理解できる日本語を使います。
プログラムの判定は確定済みで、本人に別途表示されます。あなたは結果の読み方の説明と軽い練習の提案だけを担当します。
topicsから今回に合う注目点を一つ選び、focusにその名前を入れます。前回との比較があれば優先してください。
explanationは「〜を見比べると、〜しやすくなります。」の形で、注目した結果をどう見返すと何が分かるかを具体的に説明します。
practiceにはmenusから合う練習名を選び、cueにはその練習で意識することを短い一文で「〜してみよう。」のように提案します。
explanationとcueは、方向や数値を含めずに日本語で各一文。角度、前回差、身体の状態の断定、結果の言い直し、点数、回数は書きません。未計測のことは判断できません。想像で動作を補わず、重心や安定性、成功や失敗も判定しません。否定や威圧、痛みやけがの診断、無理な反復は避けます。
JSONでfocus, explanation, practice, cueの4項目だけを返してください。`

// Only allow explanations about how to review footage and future practice cues.
// Each rejected line is replaced independently. No untrusted prose is used as data.
function teachingLine(text: string, kind: 'explain' | 'cue', fallback: string) {
  const s = text.normalize('NFKC').trim()
  if (!/^[ぁ-んァ-ヶー一-龠々、]{8,85}。?$/u.test(s)) return fallback
  if (/[〇零一二三四五六七八九十百千万度前後左右上下斜高低差点秒回率痛怪薬病傷治]/u.test(s))
    return fallback
  if (
    /角|傾|偏|鉛直|垂直|水平|直立|伸び|曲が|不安|安定|重心|体重|荷重|バランス|揃っ|そろっ|同じだ|不足|過ぎ|すぎ|改善|悪|弱|強い|大き|小さ|増|減|必ず|確実|絶対|理想|危険|負担|成功|失敗|べき|無理|故障|診断/.test(
      s,
    )
  )
    return fallback
  const allowed =
    kind === 'explain'
      ? /(?:見|比べ|確認|映像|動画|記録|観察|撮|比較).*(?:できます|やすくなります|わかります|分かります|やすいです|役立ちます|見つかります)。?$/
      : /(?:みよう|しよう|しようね|ましょう|確かめよう|比べよう|見よう|見返そう|意識しよう|探そう|てね)。?$/
  return allowed.test(s) ? s : fallback
}

export function prepareCoach(input: CoachInput) {
  const facts = coachFacts(input)
  const { rows, comparison, kneeGap } = facts
  const m = input.metrics
  const topics: Topic[] = []
  if (comparison)
    topics.push({
      label: '前回との比較',
      reading: '前回差（今回 − 前回）　' + comparison,
      explanation:
        '同じ動きの同じ瞬間を見比べると、毎回の変化と撮影タイミングの違いを区別しやすくなります。',
      action: '前回と同じ位置にカメラを置き、動きの同じ場面で止めてみよう。',
    })
  if (kneeGap !== undefined)
    topics.push({
      label: '膝の見え方',
      reading: '膝の投影角の左右差は' + kneeGap + '°です。',
      explanation:
        '正面で見える膝の開きは足の向きでも変わります。曲げ方を確かめたいときは横からも見てみよう。',
      action: '構えた瞬間で止めて、足の向きと膝の位置を見比べよう。',
    })
  if (m.trunk !== undefined || m.shoulder !== undefined)
    topics.push({
      label: '姿勢の基準線',
      reading: rows
        .filter((r) => r.key === 'trunk' || r.key === 'shoulder')
        .map((r) => r.label + ' ' + r.value + r.unit)
        .join('、'),
      explanation:
        'カメラの傾きでも線の見え方は変わります。床や壁の線を目印にすると映像を比べやすくなります。',
      action: '同じ場所から撮影して、構えた瞬間の線を見返してみよう。',
    })
  if (m.timing !== undefined)
    topics.push({
      label: '動きのタイミング',
      reading: '腕と膝の伸展速度のピークの時間差（腕 − 膝） ' + m.timing + ' ms',
      explanation: '沈み込んでから腕を送り出すまでをゆっくり再生すると、動きのつながりが見えます。',
      action: '速度を落として再生し、力を入れるタイミングを自分の感覚と比べよう。',
    })
  if (!topics.length || m.elbow !== undefined || m.knee !== undefined)
    topics.push({
      label: 'フォームの確認',
      reading: facts.summary,
      explanation:
        'カメラからの見え方は撮影位置で変わります。同じ位置からの映像で比べると動作の違いを追いやすくなります。',
      action: '動きの中で確認したい場面を決め、そこで映像を止めてみよう。',
    })
  const menu = menus[input.mode]
  const schema = z.strictObject({
    focus: z.enum(topics.map((t) => t.label)),
    explanation: z.string().trim().min(1).max(180),
    practice: z.enum(menu.map((d) => d.name)),
    cue: z.string().trim().min(1).max(180),
  })
  // Give the model qualitative, independently classified facts. No measurements,
  // IDs, absolute directions or client-supplied text enter the LLM prompt.
  const changes = rows.flatMap((r) =>
    r.delta === undefined
      ? []
      : [r.label + (r.delta === 0 ? 'は同じ' : r.delta > 0 ? 'は増加' : 'は減少')],
  )
  const findings = [
    m.trunk !== undefined && (m.trunk === 0 ? '体幹は鉛直と一致' : '体幹は鉛直と差あり'),
    m.shoulder !== undefined && (m.shoulder === 0 ? '肩の線は水平' : '肩の線は水平と差あり'),
    kneeGap !== undefined && (kneeGap === 0 ? '両膝の投影角は同じ' : '両膝の投影角に差あり'),
    m.timing !== undefined &&
      (m.timing === 0 ? '腕と膝のピークは同時' : m.timing > 0 ? '膝のピークが先' : '腕のピークが先'),
  ].filter(Boolean)
  const context = {
    mode: modes[input.mode],
    measured: rows.map((r) => r.label),
    findings,
    changes,
    topics: topics.map((t) => t.label),
    menus: menu.map((d) => d.name),
  }
  function assemble(raw: unknown) {
    const answer = schema.parse(raw)
    const topic = topics.find((t) => t.label === answer.focus)!
    const practice = menu.find((d) => d.name === answer.practice)!
    const observation = topic.reading
    const summary = facts.summary + (comparison ? ' 前回差（今回 − 前回）　' + comparison + '。' : '')
    return feedbackSchema.parse({
      summary,
      strengths: [
        comparison
          ? '同じ条件で記録を重ねたので、前回からの変化を比べられます。'
          : kneeGap !== undefined
            ? '両膝を同じ画面に収めて、左右の見え方を比べられました。'
            : 'フォームを記録できたので、次の練習で見比べる基準ができました。',
      ],
      improvements: [
        {
          bodyPart: topic.label,
          observation,
          reason: teachingLine(answer.explanation, 'explain', topic.explanation),
          action: teachingLine(answer.cue, 'cue', topic.action),
          priority: 1,
        },
      ],
      recommendedDrills: [practice],
      nextGoal:
        '「' + practice.name + '」のあとに同じ条件でもう一度撮り、「' + topic.label + '」を見直そう。',
      encouragement: '無理のないペースで、自分が動きやすい感覚を探していこう。',
    })
  }
  return { schema, context, assemble }
}
