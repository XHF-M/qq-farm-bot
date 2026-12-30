const fs = require('fs')
const path = require('path')
const dir = __dirname
const icons = JSON.parse(fs.readFileSync(path.join(dir, 'icons.json'), 'utf8'))
let syms = '<svg xmlns="http://www.w3.org/2000/svg" style="position:absolute;width:0;height:0;overflow:hidden" aria-hidden="true">'
for (const [k, v] of Object.entries(icons))
  syms += `<symbol id="ic-${k.replace(':', '-')}" viewBox="0 0 ${v.w} ${v.h}">${v.b}</symbol>`
syms += '</svg>'
const t = fs.readFileSync(path.join(dir, 'preview.template.html'), 'utf8')
fs.writeFileSync(path.join(dir, 'overview-redesign-preview.html'), t.replace('<!--SPRITE-->', syms))
console.log('built preview')
