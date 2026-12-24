import { formatValue, labelOf, metricDelta, metricInfo, shoot, type Metrics, type Options } from './math'
type Reading = Options & { metrics: Metrics; confidence?: number }
export function difference(now: Reading, old?: Reading) {
  if (!old) return ''
  for (const key of [
    'extension',
    'timing',
    'hipRange',
    'widthRatio',
    'wristHeight',
    'knee',
    'elbow',
    'trunk',
  ]) {
    const diff = metricDelta(now.metrics[key], old.metrics[key])
    if (!Number.isFinite(diff)) continue
    return (
      metricInfo(key, now.hand).label +
      (diff === 0
        ? 'は比較した記録と同じです。'
        : 'の差は ' + (diff > 0 ? '+' : '') + formatValue(key, diff, now.hand) + ' です。')
    )
  }
  return ''
}
// Prompts invite replay or repeated observations, not biomechanical grading.
// Coaching context: https://about.fiba.basketball/en/wabc-coaching-development-project
export function guidance({ mode, hand, direction, metrics: m, confidence }: Reading, video: boolean) {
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
