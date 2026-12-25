import { z } from 'zod'
import { coachFacts, metricDelta } from '../../src/coachFacts'
import { feedbackSchema, type CoachInput, type Feedback } from '../../src/coachSchema'
import { modes } from '../../src/features/pose/math'
import { anglePolicy } from '../../src/features/pose/uncertainty'

type Drill = Feedback['recommendedDrills'][number]
type Topic = {
  timing?: boolean
  label: string
  reading: string
  explanations: [string, string]
  watch: string
  purpose: string
  action: string
}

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
const rhythm = drill(
  '腕と膝のリズムを撮り比べる',
  '真横にカメラを固定して、ボールなしで普段どおりのシュート動作をなぞろう。映像をゆっくり再生して、膝と腕を伸ばすタイミングを見比べよう。',
  '2回',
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
      '楽に立った姿勢から、守備の構えを作って短く止まろう。両足で床を感じながら立ち姿勢に戻り、ゆっくり繰り返そう。',
    ),
    drill(
      '合図でストップ',
      '守備の構えでその場でゆっくり足踏みしよう。自分で「ストップ」と声を出して止まり、再び動き出せる構えを探そう。',
    ),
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
function coachPrompt(mode: CoachInput['mode'], timed: boolean) {
  const instruction = timed
    ? '時間差は同じ側の腕と膝の伸展速度が最大になる瞬間を比較します。この話題ではwatchとcueに「腕」と「膝」を含め、伸ばし始めや伸ばし終わり、左右の比較には触れません。'
    : mode === 'jump' || mode === 'defense'
      ? '膝や体幹など、実際に計測した箇所の見返し方を提案します。腕や肘、手首、シュートのタイミングには触れません。'
      : '測定項目にある関節や姿勢の見返し方を提案します。計測していない動作のタイミングを推測しません。'
  return `あなたは学生バスケットボール選手を指導する親しみやすいコーチです。初心者にも理解できる日本語を使います。
プログラムの判定は確定済みで、本人に別途表示されます。あなたは結果の読み方の説明と軽い練習の提案だけを担当します。
判定保留の項目は骨格検出の誤差でも説明できます。増減、実際の変化、左右の優劣や矯正の必要性を推測せず、同じ場面を撮り直す方法を提案します。どの差についても、上達や悪化を断定しません。
topicsには今回の測定項目に対応した解説の候補があります。findingsとchangesをもとに、最も役立つ解説を一つ選んでfocusにそのまま入れます。changesに項目があれば前回差を説明する候補を優先します。
結果の読み方を「【watch】を見比べると、【purpose】を確認しやすくなります。」という一文で説明します。watchには映像のどこを見るか、purposeには何が分かるかを書きます。両方とも短い名詞句のみ。例はwatch「構えた瞬間のつま先の向き」、purpose「動き出しやすい足の置き方」。同じことを繰り返さず、選手が試せる具体的な内容にします。
watchとpurposeは「確認」「把握」のような動作で終わらず、「位置」「向き」「変化」「違い」など観察できる対象で終わります。
practiceにはmenusから合う練習名を選び、cueには練習中に観察することを「〜に注目してみよう。」のように提案します。左右をそろえる、特定の姿勢に直すといった指示はしません。
${instruction}
数値、方向、状態の断定、結果の言い直し、点数、回数は書きません。未計測のことは判断できません。想像で動作を補わず、重心や安定性、成功や失敗も判定しません。否定や威圧、痛みやけがの診断、無理な反復は避けます。
JSONでfocus, watch, purpose, practice, cueの5項目だけを返してください。`
}

// Validate the two noun phrases independently of the practice cue. None of these
// fields is used to construct the observation or recompute the athlete's data.
function teachingLine(text: string, kind: 'phrase' | 'cue', fallback: string) {
  if (!text || text.length > (kind === 'phrase' ? 100 : 180)) return fallback
  const clean = text.normalize('NFKC').trim().replace(/。$/, '')
  const s =
    kind === 'phrase'
      ? clean.replace(/(?:を|の)?(?:把握|比較|確認|理解|チェック|観察|見直し)(?:すること)?$/, '')
      : clean
  if (!/^[ぁ-んァ-ヶー一-龠々、]{3,80}$/u.test(s)) return fallback
  const checked = s.replace(/左右の|前回の|今回の|角度|高さ|速度|一緒に|一歩/g, '')
  if (
    /良|上達|向上|進歩|成長|上手|うまく|よくな|よくする|よくでき|よい|いい|きれい|綺麗|優れ|劣|悪化|後退|退化|修正|乱れ|きちんと|欠点|問題|課題|変わった|変化した|変化して|変わって|変わら|高まった|整った|近づいた/.test(
      checked,
    )
  )
    return fallback
  if (/[〇零一二三四五六七八九十百千万度前後左右斜秒率痛怪薬病傷治]/u.test(checked)) return fallback
  if (
    /角|傾|偏|鉛直|垂直|水平|直立|伸びて|曲がっ|不安|安定|重心|体重|荷重|揃っ|そろっ|同じだ|不足|過ぎ|すぎ|改善|悪|弱|強い|大き|小さ|増|減|必ず|確実|絶対|理想|危険|負担|成功|失敗|べき|無理|故障|診断|よりも|すでに|高い|低い/.test(
      checked,
    )
  )
    return fallback
  if (
    /揃|そろ|くっつ|矯正|正し|寄せ|近づけ|バランス|把握|合わせて|縮め|なくす|なくそ|ボール|リング|軌道|回転|リリース|命中|飛距離|跳躍高|ジャンプの高さ|滞空|衝撃|着地の強さ|得点|点数|筋力|負荷|床反力/.test(
      s,
    )
  )
    return fallback
  if (kind === 'phrase') {
    if (s.length > 32 || /[、を]|です|ます|している|だった|あるため|なので|確認/.test(s)) return fallback
    return /(?:位置|足幅|高さ|間隔|変化|向き|動き|違い|角度|開き|時間差|角度差|つながり|見え方|置き方|曲げ方|使い方|動き方|タイミング|リズム|フォーム|ステップ|瞬間|構え|様子|姿勢|動作|場面|軌道|関係|形|線)$/.test(
      s,
    )
      ? s
      : fallback
  }
  return /(?:注目|見返|見比べ|記録|撮影|観察|確認|確かめ|映像|見て|振り返|見直)/.test(s) &&
    /(?:みよう|しよう|しようね|ましょう|確かめよう|比べよう|見よう|見返そう|探そう|てね)$/.test(s)
    ? s + '。'
    : fallback
}

// Comparisons need a mode-specific explanation. Only offer interpretations
// supported by the measurements actually shared with the Worker.
function comparisonReadings(input: CoachInput): Topic['explanations'] | undefined {
  const { mode, differences: d } = input
  if ((mode === 'shot' || mode === 'free') && d.timing !== undefined && input.metrics.timing === 0)
    return [
      '今回の時間差は計測上ゼロです。前回差の符号は、前回から時間差がどう変わったかを示します。',
      '今回、腕と膝のピークは同じ区間にありました。コマの間の細かい時間差は分かりません。',
    ]
  if ((mode === 'shot' || mode === 'free') && d.timing !== undefined)
    return [
      '腕と膝の時間差は、伸ばす速さが最大になった順番を表します。どちらが先かは「今回」の欄の符号で読み取ります。',
      '時間差の前回差には、腕と膝の順番の変化も反映されます。動きがどれだけ同時に近いかを比べるときは、各回の時間差の絶対値を見ます。',
    ]
  if (mode === 'free' && d.elbow !== undefined)
    return [
      'フリースローでは、映像を止める瞬間によって肘の角度が変わります。前回と同じ動作の場面を選ぶと比べやすくなります。',
      '肘の前回差は画面に映った角度の差です。フリースローの成否はこの数値だけでは分かりません。',
    ]
  if (mode === 'shot' && d.elbow !== undefined)
    return [
      '肘の角度は画像に映った肩と肘と手首から求めています。前回と同じ方向から撮ると、シュート動作の違いを見つけやすくなります。',
      '肘の角度の前回差と、シュート動作中に肘が伸びた量は別の値です。前回差は別々の記録を比べます。',
    ]
  if (mode === 'dribble' && d.elbow !== undefined)
    return [
      'ドリブル中の肘の角度は手を押し下げるときと戻すときで変わります。前回と同じ場面で比べましょう。',
      '肘の前回差は画面上の測定値の差です。肘の角度からボールの高さや床に触れた瞬間を判断することはできません。',
    ]
  if (mode === 'jump' && d.knee !== undefined)
    return [
      'ジャンプの膝の角度は、腰と膝と足首を結んだ線で測ります。前回と同じ場面で比べても、角度から跳躍高は分かりません。',
      '膝の前回差は、画像上での膝の開きの変化を表します。跳んだ高さや着地の衝撃の変化を示す値ではありません。',
    ]
}

// The observation always includes the comparison, even if the selected
// explanation focuses on a single measurement. Only the program supplies numbers.
function comparisonText(facts: ReturnType<typeof coachFacts>) {
  if (!facts.comparison) return ''
  const { rows, kneeGap } = facts
  const timing = rows.find((r) => r.key === 'timing')
  const left = rows.find((r) => r.key === 'leftKnee')?.previous
  const right = rows.find((r) => r.key === 'rightKnee')?.previous
  const peak = (n: number) => (n === 0 ? '同時' : (n > 0 ? '膝' : '腕') + 'が' + Math.abs(n) + ' ms先')
  let note = ''
  if (timing?.previous !== undefined) {
    note =
      '抽出したコマで伸展速度のピークを比べると、前回は' +
      peak(timing.previous) +
      '、今回は' +
      peak(timing.value) +
      'です。'
  } else if (kneeGap !== undefined && left !== undefined && right !== undefined) {
    note = '膝の左右差は前回' + Math.abs(metricDelta(left, right)) + '°、今回' + kneeGap + '°です。'
  } else {
    const row = rows.find((r) => r.previous !== undefined && (r.key === 'elbow' || r.key === 'knee'))
    if (row) note = row.label + 'の角度は前回' + row.previous + '°、今回' + row.value + '°です。'
  }
  return note + '前回差（今回 − 前回）　' + facts.comparison
}

export function prepareCoach(input: CoachInput) {
  const facts = coachFacts(input)
  const { rows, comparison, kneeGap } = facts
  const changeText = comparisonText(facts)
  const m = input.metrics
  const shooting = input.mode === 'shot' || input.mode === 'free'
  const shotTiming = shooting && m.timing !== undefined
  const estimates = shooting
    ? [
        shotTiming && '腕と膝の時間差',
        m.extension !== undefined && '肘の伸展量',
        m.hold !== undefined && '腕の維持時間',
        m.spread !== undefined && '伸展量のばらつき',
      ].filter(Boolean)
    : []
  // This threshold only changes review guidance. Visibility is not angular accuracy.
  const recheck = facts.review
  const held = rows.some((r) => r.policy === 'hold')
  const motionNote = estimates.length
    ? estimates.join('・') + 'は抽出したコマからの推定値です。ボールが手を離れた瞬間は判定できません。'
    : ''
  const hasTimingChange = shotTiming && input.differences.timing !== undefined
  const topics: Topic[] = []
  if (comparison)
    topics.push({
      timing: hasTimingChange,
      label: '前回との比較',
      reading: changeText,
      explanations:
        comparisonReadings(input) ??
        (held || (recheck && facts.comparisonNote)
          ? [
              '撮影距離や関節の見え方が違うだけでも、画面上の角度は変わります。同じ場所から撮って比べましょう。',
              '同じ動きでも、映像を止める瞬間がずれると角度が変わります。前回と今回の動作の時点をそろえましょう。',
            ]
          : [
              kneeGap !== undefined &&
              (input.differences.leftKnee !== undefined || input.differences.rightKnee !== undefined)
                ? '膝の左右差は今の両膝を比べた値です。前回差では、同じ膝が前回からどれだけ変わったかを見ます。'
                : '前回差は同じ項目を時間をおいて比べた値です。今回の姿勢そのものは「今回」の欄で確認できます。',
              '前回差のプラスは値が増えたこと、マイナスは減ったことを表します。上達したかどうかは、符号だけでは決まりません。',
            ]),
      watch: hasTimingChange ? '腕と膝が伸びる場面' : '前回と今回の同じ場面',
      purpose: hasTimingChange ? '動きのつながり' : '骨格の点と関節の位置',
      action: '前回と同じ位置にカメラを置き、動きの同じ場面で止めてみよう。',
    })
  if (kneeGap !== undefined)
    topics.push({
      label: '膝の見え方',
      reading: '膝の投影角の左右差は' + kneeGap + '°です。',
      explanations: [
        kneeGap === 0
          ? '画面では両膝が同じ角度に見えます。足の向きによって見え方が変わるので、曲げ方は真横からも確認できます。'
          : '正面から見た膝の角度は、足先の向きでも変わります。左右差だけで曲げ方の良し悪しは判断できません。',
        '膝の投影角は、画像の中で腰と膝と足首を結んだ角度です。どちらの足が手前かは、この値からは分かりません。',
      ],
      watch: '構えたときの膝と足先の位置',
      purpose: '動きやすい足幅',
      action: '構えた瞬間で止めて、足の向きと膝の位置を見比べよう。',
    })
  if (m.trunk !== undefined || m.shoulder !== undefined)
    topics.push({
      label: '姿勢の基準線',
      explanations: [
        m.shoulder !== undefined && m.trunk !== undefined
          ? '体幹は縦の線、両肩は横の線が基準です。同じ数値でも、それぞれ別の線との開きを表します。'
          : '基準線との開きは画像の中で測っています。カメラの傾きによっても数値は変わります。',
        '線の傾きは大きさだけを記録しています。向きが知りたいときは骨格を元の映像に重ねて見てみましょう。',
      ],
      reading: rows
        .filter((r) => r.key === 'trunk' || r.key === 'shoulder')
        .map((r) => r.label + ' ' + r.value + r.unit)
        .join('、'),
      watch: '床や壁の線と骨格の線',
      purpose: 'カメラの向きによる見え方の違い',
      action: '同じ場所から撮影して、構えた瞬間の線を見返してみよう。',
    })
  if (m.timing !== undefined)
    topics.push({
      timing: true,
      label: '動きのタイミング',
      explanations: [
        '伸ばす速さが最大になった瞬間を比べています。腕や膝が伸びきる瞬間とは区別しましょう。',
        m.timing === 0
          ? '計測上は腕と膝の伸展速度のピークが同時です。コマの間の細かい時間差は分かりません。'
          : '時間差は腕と膝を伸ばす速さが最大になる順番を知る手がかりです。',
      ],
      reading: '腕と膝の伸展速度のピークの時間差（腕 − 膝） ' + m.timing + ' ms',
      watch: '膝と腕を伸ばす速さが最大になる瞬間',
      purpose: '動きのつながり',
      action: '速度を落として再生し、力を入れるタイミングを自分の感覚と比べよう。',
    })
  if (!topics.length || m.elbow !== undefined || m.knee !== undefined)
    topics.push({
      label: 'フォームの確認',
      explanations: [
        'カメラを置く位置によって関節の見え方も変わります。撮る位置を床に印しておくと比べやすくなります。',
        '同じ動作でも、映像を止めた瞬間で結果は変わります。構えなど、比べる場面を先に決めておきましょう。',
      ],
      reading: facts.summary,
      watch: '同じ位置から撮った映像',
      purpose: '動き始めの姿勢の違い',
      action: '動きの中で確認したい場面を決め、そこで映像を止めてみよう。',
    })
  const menu = menus[input.mode].map((item) => (shotTiming && item === repeat ? rhythm : item))
  // Make the explanation itself an independent model choice. The client can
  // still show it if a free-form review phrase is unsuitable for display.
  const explanations = topics.flatMap((t) => t.explanations)
  // Keep both choices and the five-field structure strict. Check prose per
  // field in teachingLine, so one empty or long string cannot lose a valid plan.
  const schema = z.strictObject({
    focus: z.enum(explanations),
    watch: z.string().trim(),
    purpose: z.string().trim(),
    practice: z.enum(menu.map((d) => d.name)),
    cue: z.string().trim(),
  })
  // Give the model qualitative, independently classified facts. No measurements,
  // IDs, absolute directions or client-supplied text enter the LLM prompt.
  const changes = rows.flatMap((r) =>
    r.delta === undefined
      ? []
      : [
          r.label +
            (r.policy === 'review'
              ? 'は骨格の再確認まで判定保留'
              : r.policy === 'hold'
                ? 'は検出誤差を考慮して判定保留'
                : r.delta === 0
                  ? 'は同じ'
                  : r.delta > 0
                    ? 'は増加'
                    : 'は減少'),
        ],
  )
  const findings = [
    m.trunk !== undefined &&
      (m.trunk === 0
        ? '体幹は鉛直と一致'
        : anglePolicy('trunk', m.trunk) === 'hold'
          ? '体幹と鉛直の差は判定保留'
          : '体幹は鉛直と差あり'),
    m.shoulder !== undefined &&
      (m.shoulder === 0
        ? '肩の線は水平'
        : anglePolicy('shoulder', m.shoulder) === 'hold'
          ? '肩と水平の差は判定保留'
          : '肩の線は水平と差あり'),
    kneeGap !== undefined &&
      (kneeGap === 0
        ? '両膝の投影角は同じ'
        : facts.gapHeld
          ? '膝の左右差は判定保留'
          : '両膝の投影角に差あり'),
    m.timing !== undefined &&
      (m.timing === 0 ? '腕と膝のピークは同時' : m.timing > 0 ? '膝のピークが先' : '腕のピークが先'),
  ].filter(Boolean)
  const context = {
    mode: modes[input.mode],
    measured: rows.map((r) => r.label),
    findings: input.dipUnresolved ? ['沈み込みの時点は不明。撮り直して確認'] : findings,
    changes,
    topics: explanations,
    menus: menu.map((d) => d.name),
  }
  function assemble(raw: unknown) {
    const answer = schema.parse(raw)
    const topic = topics.find((t) => t.explanations.includes(answer.focus))!
    const practice = menu.find((d) => d.name === answer.practice)!
    // A well-detected skeleton may still refer to an arbitrary instant.
    // Keep the menu choice, but don't interpret it as a known shot phase.
    if (input.dipUnresolved) {
      return feedbackSchema.parse({
        summary: facts.summary,
        strengths: ['映像を止めて、肩・肘・手首の位置を確かめられます。'],
        improvements: [
          {
            bodyPart: '撮影する区間',
            observation: facts.summary,
            reason: '代表コマは動画ごとに違う場面になるため、角度だけでフォームの変化は判断できません。',
            action: '利き手側の真横から、構え、膝を曲げる動き、腕を伸ばした後までを続けて撮ってみよう。',
            priority: 1,
          },
        ],
        recommendedDrills: [practice],
        nextGoal: 'シュートを1本だけ撮り、膝から手首までが映っているか確認しよう。',
        encouragement: 'カメラの高さと向きをそろえると、同じ場面を見返しやすくなります。',
      })
    }
    const combined = topic.reading + '　' + changeText
    const observation = !changeText
      ? topic.reading
      : topic.reading === changeText || combined.length > 380
        ? changeText
        : combined
    // Read watch and purpose together. An apparent asymmetry can be implied
    // across two phrases, even if neither fragment asserts it on its own.
    const impliesAsymmetry = (text: string) =>
      facts.gapHeld &&
      /左右|左膝|右膝|両脚|両足|膝|ひざ/.test(text) &&
      /違|差|異な|ずれ|ズレ|ばらつき|不均等/.test(text)
    const equalCue =
      kneeGap === 0
        ? '画面上で両膝が同じ角度に見える場面を止めて、足先の向きも見返してみよう。'
        : '正面で映像を止めて、膝の骨格の点が実際の位置と重なるか見てみよう。'
    // A side view tracks arm vs knee on the same side, never left vs right.
    // Guard each generated fragment, even if another fragment was valid.
    const relevant = (raw: string, needBoth = false) => {
      const s = raw.normalize('NFKC')
      if (kneeGap === undefined && /左右/.test(s)) return ''
      if (shooting) {
        // Only the computed readings can say which peak came first. Guard
        // non-timing topics too, including comparisons with just one timing.
        const order = s.replace(/つま先|指先|足先/g, '')
        if (
          /先に|先行|[がは]先|遅[れいく]|早[いく]|速い|同時|同じタイミング|一緒に伸|(?:膝|腕|肘)から(?:伸|動|始)/.test(
            order,
          )
        )
          return ''
        if (!topic.timing && /時間差|時差|タイミング|ピーク|伸展速度|最も速|順番|順序|先後/.test(s))
          return ''
        if (topic.timing && !hasTimingChange && /前回|以前|変化|違い|推移/.test(s)) return ''
      }
      if (m.timing === 0 && /順番|順序|先に|先行|遅れ|早い|速い|先後|時間差の違い/.test(s)) return ''
      if ((input.mode === 'defense' || input.mode === 'jump') && /肘|手首|腕|シュート/.test(s)) return ''
      if (shotTiming && /始め|始ま|終わ|終え|終了|伸ばしき|伸ばし切|伸びき|伸び切|開始/.test(s))
        return ''
      if (!topic.timing) return s
      if (
        /左右|両足|両腕|始め|伸びき|伸び切|開始|先に|先行|遅れ|早い|速い|同時|利き手|足先|肩|手首/.test(
          s,
        )
      )
        return ''
      return !needBoth || (s.includes('腕') && s.includes('膝')) ? s : ''
    }
    const watch = teachingLine(relevant(answer.watch, true), 'phrase', topic.watch)
    const purpose = teachingLine(relevant(answer.purpose), 'phrase', topic.purpose)
    const fallback = topic.timing
      ? '映像をゆっくり再生し、腕と膝がそれぞれ最も速く伸びる場面を見比べてみよう。'
      : topic.action
    const reason = impliesAsymmetry(watch + purpose)
      ? '膝と足先の位置を元の映像で一緒に確認してみましょう。'
      : watch === purpose
        ? watch + 'を見比べるときは、カメラの位置と映像を止めるタイミングを同じにしてみよう。'
        : watch + 'を見比べると、' + purpose + 'を確認しやすくなります。'
    const prefix = recheck
      ? input.confidence < 0.8
        ? '骨格の検出が不確かなため参考値です。'
        : '比較する骨格が不確かなため前回差は参考値です。'
      : estimates.length
        ? '映像からの推定値です。'
        : ''
    const current = prefix + facts.summary
    const summary = current + (comparison ? ' 前回差（今回 − 前回）　' + comparison + '。' : '')
    const note = facts.comparisonNote + facts.gapNote
    // Keep all numerical observations and the uncertainty message even when
    // a full summary would exceed the bounded response format.
    const explanation = recheck
      ? facts.comparisonNote
        ? ''
        : comparison
          ? '前回差は検出のずれでも生じます。映像でも確認しましょう。'
          : '関節の検出が不確かなため、今回は数値だけでフォームを判断できません。'
      : answer.focus + reason
    const fullReason = explanation + note + motionNote
    // Keep arithmetic available but do not interpret an uncertain track as a change
    // in technique. Only the menu choice, never free text, is used in that case.
    const review = '骨格の点が実際の関節に重なっているか、映像を止めて見てみよう。'
    return feedbackSchema.parse({
      summary:
        (summary + note).length <= 380 ? summary + note : summary.length <= 380 ? summary : current,
      strengths: [
        recheck
          ? '見返すための記録が残せました。まず映像と骨格を照らし合わせましょう。'
          : comparison
            ? '前回と今回の記録がそろいました。撮影距離や構えが違うと、見える角度も変わります。'
            : kneeGap !== undefined
              ? '両膝を同じ画面に収めて、左右の見え方を比べられました。'
              : 'フォームを記録できたので、次の練習で見比べる基準ができました。',
      ],
      improvements: [
        {
          bodyPart: recheck ? '骨格の確認' : topic.label,
          observation: recheck
            ? comparison
              ? prefix + '前回差（今回 − 前回）　' + comparison
              : current
            : observation,
          reason: fullReason.length <= 380 ? fullReason : note + motionNote,
          action: recheck
            ? review
            : impliesAsymmetry(answer.cue)
              ? equalCue
              : teachingLine(relevant(answer.cue, true), 'cue', fallback),
          priority: 1,
        },
      ],
      recommendedDrills: [practice],
      nextGoal: recheck
        ? '明るい場所でカメラを固定し、全身と伸ばした手が映るように撮り直そう。'
        : '「' + practice.name + '」のあとに同じ条件でもう一度撮り、「' + topic.label + '」を見直そう。',
      encouragement: '無理のないペースで、自分が動きやすい感覚を探していこう。',
    })
  }
  return { schema, context, assemble, prompt: coachPrompt(input.mode, shotTiming) }
}
