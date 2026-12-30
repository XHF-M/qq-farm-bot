const fs = require('fs')
const path = require('path')
const s = fs.readFileSync(path.join(__dirname, 'overview-redesign-preview.html'), 'utf8')
const style = s.match(/<style>([\s\S]*?)<\/style>/)[1]
const hex = [...new Set(style.match(/#[0-9a-fA-F]{3,8}/g) || [])]
console.log('HEX:', hex.join(' '))
const px = [...new Set(style.match(/[\d.]+px/g) || [])]
console.log('PX:', px.join(' '))
const raw = []
style.split('\n').forEach((line) => {
  if (/--[\w-]+:\s*[\d.]+px/.test(line))
    return
  if (line.includes('px'))
    raw.push(line.trim())
})
console.log('RAW_PX_LINES:', raw.join(' | '))
const inline = [...s.matchAll(/style="([^"]+)"/g)].map(m => m[1])
console.log('INLINE:', inline.join(' ; '))
console.log('emdash:', (s.match(/——/g) || []).length, 'Inter:', /Inter/i.test(s), 'violet:', /purple|violet|8f79bc/i.test(s))
const stripped = s.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '')
console.log('extrefs:', /<link|<script src|https?:\/\//.test(stripped))
console.log('icons used:', [...new Set([...s.matchAll(/href="#([\w-]+)"/g)].map(m => m[1]))].length)
