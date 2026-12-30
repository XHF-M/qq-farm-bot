const fs = require('fs')
const path = require('path')
const IGNORE = new Set(['meta', 'link', 'title', 'style', 'script'])
function build() {
  const dir = __dirname
  let html = fs.readFileSync(path.join(dir, 'overview-redesign-preview.html'), 'utf8')
  const probe = `<script>
window.addEventListener('load', function () {
  var out = []
  var push = function (k, v) { out.push(k + ' = ' + v) }
  push('doc', document.documentElement.scrollWidth + 'x' + document.documentElement.scrollHeight)
  var cards = document.querySelectorAll('.card')
  for (var i = 0; i < cards.length; i++) {
    var el = cards[i], r = el.getBoundingClientRect()
    push('card' + i, el.className.split(' ').slice(1).join('.') + ' x=' + Math.round(r.x) + ' y=' + Math.round(r.y) + ' w=' + Math.round(r.width) + ' h=' + Math.round(r.height) + ' sw=' + el.scrollWidth + '/' + el.clientWidth + ' sh=' + el.scrollHeight + '/' + el.clientHeight)
  }
  var bad = []
  var all = document.querySelectorAll('*')
  for (var j = 0; j < all.length; j++) {
    var e = all[j], b = e.getBoundingClientRect()
    if (b.width === 0) continue
    var nm = typeof e.className === 'string' ? e.className : e.tagName
    if (b.right > 1440.5 || b.left < -0.5) bad.push('OUT:' + nm + ' ' + Math.round(b.left) + '-' + Math.round(b.right))
    if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) bad.push('OVF_W:' + nm + ' ' + e.scrollWidth + '>' + e.clientWidth)
  }
  push('bad', bad.length ? bad.join(' || ') : 'none')
  var p = document.createElement('pre'); p.id = 'report'; p.textContent = out.join(' ;; ')
  document.body.appendChild(p)
})
</script>`
  fs.writeFileSync(path.join(dir, 'shoot-tmp.html'), html.replace('</body>', probe + '</body>'))
}
build()
