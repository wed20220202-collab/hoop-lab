import type { Analysis } from '../../database'
import { comparableMetric, isReleaseMetric, releaseReview, sameReference } from './comparison'
import { labelOf, metricDelta, metricInfo, shoot, type Metrics, type Options } from './math'
import { angleLimit, anglePolicy, extensionNote, unreliable } from './uncertainty'

type Reading = Options & { metrics: Metrics; confidence?: number; detail?: Analysis['detail'] }

export function manualDelta(now: Analysis, old: Analysis, key: string) {
  if (!comparableMetric(now, old, key)) return
  const delta = metricDelta(now.metrics[key], old.metrics[key])
  if (!Number.isFinite(delta)) return
  const dipDelta =
    key === 'extension' && shoot(now.mode) && comparableMetric(now, old, 'elbow')
      ? metricDelta(now.metrics.elbow, old.metrics.elbow)
      : undefined
  const policy = anglePolicy(key, delta, unreliable(now) || unreliable(old), dipDelta)
  return { delta, policy }
}

export function difference(now: Analysis, old?: Analysis, selected?: string) {
  if (!old) return ''
  const key =
    selected ??
    Object.keys(now.metrics).find(
      (k) => Number.isFinite(now.metrics[k]) && Number.isFinite(old.metrics[k]),
    )
  if (!key) return ''
  if (isReleaseMetric(key) && sameReference(now, old)) {
    const current = releaseReview(now.detail)
    const previous = releaseReview(old.detail)
    if (current === 'ambiguous' || previous === 'ambiguous')
      return (
        (current === 'ambiguous' ? '今回' : '比較対象') +
        'のリリース時点を特定できなかったため、この項目の差は表示しません。'
      )
    if (current !== previous)
      return 'リリースの確認方法が異なるため、この項目の差は表示しません。両方の動画を再解析してください。'
    if (key === 'timing') {
      if (now.metrics.timing == null) return '今回の時間差を測れなかったため、差を表示しません。'
      if (old.metrics.timing == null) return '比較対象の時間差を測れなかったため、差を表示しません。'
      if (!comparableMetric(now, old, key))
        return '時間差の確認方法が異なるため、この項目の差を表示しません。両方の動画を再解析してください。'
    }
  }
  const result = manualDelta(now, old, key)
  if (!result) return ''
  const { delta, policy } = result
  const { label, unit } = metricInfo(key, now.hand)
  const value =
    label + 'の差は ' + (delta > 0 ? '+' : '') + delta + (unit === '%' ? ' pt' : unit) + ' です。'
  if (policy === 'review')
    return (
      value + '骨格の検出が不確かなため、判定を保留します。両方の映像で関節の位置を確認してください。'
    )
  if (policy === 'hold' && key === 'extension' && Math.abs(delta) > angleLimit(key)!)
    return value + extensionNote + '両時点の検出誤差が重なるため、伸展量の変化は判定保留です。'
  if (policy === 'hold')
    return value + '差が' + angleLimit(key) + '°以内のため、検出誤差を考慮して判定を保留します。'
  return policy === 'measured' ? value + 'この差だけではフォームの良し悪しは判断できません。' : value
}
// Prompts invite replay or repeated observations, not biomechanical grading.
// Coaching context: https://about.fiba.basketball/en/wabc-coaching-development-project
export function guidance(reading: Reading, video: boolean) {
  const { mode, hand, direction, metrics: m, confidence, detail } = reading
  const side = labelOf(hand)
  if (confidence !== undefined && confidence < 0.8) {
    return {
      key: Object.keys(m)[0] ?? 'trunk',
      cue: '骨格の位置',
      advice:
        '今回は関節の検出に不確かな部分があります。計測値を参考に、映像と骨格が重なるか確認しましょう。',
      next: '明るい場所でスマホを固定し、手首や足首まで隠れないようにもう一度撮ってみよう。',
    }
  }
  if (shoot(mode)) {
    if (video && direction === 'side' && releaseReview(detail) === 'ambiguous')
      return {
        key: 'elbow',
        cue: side + '腕の映り方',
        advice:
          '沈み込みは確認できましたが、その後に肘が再び伸びて見えるため、リリースの時点を特定できませんでした。',
        next: '利き手側の真横にスマホを固定し、構えから打ち終わりまで肩・肘・手首が隠れないように撮ってみよう。',
      }
    if (m.timing != null) {
      const lead =
        m.timing === 0 ? 'ほぼ同時' : Math.abs(m.timing) + ' ms ' + (m.timing > 0 ? '膝が先' : '腕が先')
      return {
        key: 'timing',
        cue: '腕と膝の順番',
        advice:
          '膝と肘が最も速く伸びたのは' +
          lead +
          'と推定しました。スロー再生で沈み込みからのつながりを見てみよう。',
        next: 'ボールなしで構えから腕を伸ばすまでをゆっくりなぞり、同じ位置からもう一度撮影。自分が打ちやすいリズムと比べよう。',
      }
    }
    if (video && direction === 'side' && m.extension != null)
      return {
        key: 'extension',
        cue: side + '腕の映り方',
        advice:
          '肘の伸展量を計測しました。腕の位置が不確かなコマがあるため、腕と膝のピークの順番は判定を保留しました。',
        next: '利き腕がカメラ側に来るように真横から撮り、肩・肘・手首が重ならずに見えるか確認してみよう。',
      }
    if (m.elbow != null)
      return {
        key: 'elbow',
        cue: side + '肘の位置',
        advice:
          'この瞬間の' +
          side +
          '肘は ' +
          m.elbow +
          '°。シュート前の構えなら、ボールを持たずに同じ姿勢を作り、手首と肘の位置を確かめよう。',
        next:
          direction === 'front'
            ? '腕の伸びは正面では判断しにくいため、次は利き手側の真横から撮影しよう。'
            : video
              ? '動作の区切りを特定できませんでした。準備から腕を伸ばした後まで、1本ずつ映してみよう。'
              : '動画なら膝と肘の伸び方も比べられます。構えから打ち終わりまでを真横から撮影しよう。',
      }
    return {
      key: 'knee',
      cue: '構えを確認',
      advice: '腕の角度は読み取れません。利き手側の肩・肘・手首を隠さずに撮影しよう。',
      next: '全身が収まるように端末を少し離し、横向きの構えで確認しよう。',
    }
  }
  if (mode === 'defense') {
    if (m.widthRatio != null)
      return {
        key: 'widthRatio',
        cue: '足幅に注目',
        advice:
          '足幅は肩幅の ' +
          m.widthRatio +
          ' 倍。構えから左右に一歩ずつ動いて、止まって戻りやすい幅を探そう。',
        next:
          m.hipRange != null
            ? '腰の上下幅は体幹長の ' +
              m.hipRange +
              '%。正面から、切り返す前後で腰の高さがどう変わるか見比べよう。'
            : '次は正面からスライドを動画で撮り、横に動いたときの腰の高さを見比べよう。',
      }
    return {
      key: 'trunk',
      cue: '腰と肩を確認',
      advice: '体幹の線を確認しながら、その場で構え、左右どちらにも動き出せる姿勢を探そう。',
      next: '足幅と左右の違いを見るには正面から、体幹の傾きには横から撮影しよう。',
    }
  }
  if (mode === 'dribble') {
    if (m.wristRange != null || m.wristHeight != null)
      return {
        key: m.wristRange != null ? 'wristRange' : 'wristHeight',
        cue: side + '手首の高さ',
        advice:
          (m.wristRange != null
            ? side + '手首の上下幅は体幹長の ' + m.wristRange + '%。'
            : m.wristHeight === 0
              ? side + '手首は画面上で腰と同じ高さです。'
              : side +
                '手首は腰より' +
                (m.wristHeight > 0 ? '上' : '下') +
                'に体幹長の ' +
                Math.abs(m.wristHeight) +
                '% です。') + 'その場でゆっくりドリブルしながら、腰と手首の高さに注目しよう。',
        next: '同じ撮影位置で速さを変えて、手首の軌跡と姿勢の変化を比べよう。ボールの高さは推定していません。',
      }
    return {
      key: 'trunk',
      cue: '姿勢に注目',
      advice: '手首の位置は読み取れません。肩から腰までの線を目印に、静止した構えと比べてみよう。',
      next: '次はドリブルする側の手が体に隠れないように撮影しよう。',
    }
  }
  return {
    key: m.hipRange != null ? 'hipRange' : 'height',
    cue: '腰の位置',
    advice:
      m.hipRange != null
        ? '腰の上下幅は体幹長の ' +
          m.hipRange +
          '%。スローで腰の動きと、膝が曲がるタイミングを見比べよう。'
        : '足首と腰の位置を確認しよう。この姿勢から跳躍の高さや着地の衝撃は判定できません。',
    next: '次は真横から、構えから着地して止まるまで全身を撮影。始めと終わりの姿勢を見比べよう。',
  }
}
