import sharp from 'sharp'
for (const width of [180, 192, 512]) {
  const logo = await sharp('public/icons/logo.svg', { density: 800 })
    .resize(Math.round(width * 0.79))
    .png()
    .toBuffer()
  await sharp({ create: { width, height: width, channels: 3, background: '#090b10' } })
    .composite([{ input: logo }])
    .png()
    .toFile('public/icons/icon-' + width + '.png')
}
