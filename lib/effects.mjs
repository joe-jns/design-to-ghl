// Scroll effects in CSS + JS (not GHL's built-in animations), config key "effects":
//   { "reveal": true, "heroIntro": true, "stickyHeader": true, "parallax": true, "countUp": true }
// Every effect is on unless set to false. The hidden state applies at once (no transition): only the way in is
// animated — a transition on the hidden state would keep the block visible during its delay. They only move opacity / transform (no layout shift), the page stays
// fully visible if the script does not run (the hidden state needs the class the script sets), and
// prefers-reduced-motion turns the motion off. The script finds its targets in the GHL page by structure
// (sections, columns, text / image / button blocks): nothing depends on ids.
//   - reveal: blocks fade in and rise as they enter the screen; cards of one row one after the other; photos
//     settle from a slight zoom;
//   - heroIntro: the first content section plays in on load (texts in reading order, then its tiles / images);
//     "own": the page's extras animate the hero themselves, the effects (intro and reveal) leave it alone;
//   - stickyHeader: a short first section (a menu bar) stays at the top; shadow + blur once the page scrolls;
//   - parallax: large photo backgrounds move slower than the page (computers only);
//   - countUp: a short heading made of a number ("25 years") counts up when it appears.

export function effectsCode(opts = {}) {
  const on = (k) => opts[k] !== false;
  const css = `
/* Effects (CSS + JS, design-to-ghl) */
@media (prefers-reduced-motion:no-preference){
html.dtg-fx .dtg-r{opacity:0;transform:translate3d(0,var(--dtg-y,24px),0)}
html.dtg-fx .dtg-r.dtg-in{opacity:1;transform:none;transition:opacity .8s cubic-bezier(.2,.7,.2,1) var(--dtg-d,0s),transform .9s cubic-bezier(.2,.7,.2,1) var(--dtg-d,0s)}
html.dtg-fx .dtg-r.dtg-img{overflow:hidden}
html.dtg-fx .dtg-r.dtg-img img{transform:scale(1.07)}
html.dtg-fx .dtg-r.dtg-img.dtg-in img{transform:none;transition:transform 1.5s cubic-bezier(.2,.7,.2,1) var(--dtg-d,0s)}
html.dtg-fx .dtg-pop{opacity:0;transform:scale(.86)}
html.dtg-fx .dtg-pop.dtg-in{opacity:1;transform:none;transition:opacity .55s ease var(--dtg-d,0s),transform .75s cubic-bezier(.2,.8,.25,1.12) var(--dtg-d,0s)}
}
@media (max-width:767px){html.dtg-fx .dtg-r{--dtg-y:16px}}
.dtg-sticky{position:sticky !important;top:0;z-index:60;transition:box-shadow .35s ease,background-color .35s ease}
.dtg-sticky.dtg-scrolled{box-shadow:0 8px 28px rgba(0,0,0,.09);-webkit-backdrop-filter:saturate(1.5) blur(12px);backdrop-filter:saturate(1.5) blur(12px)}
`;
  const js = `(function(){
var d=document,h=d.documentElement,W=window,reduce=W.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
var arr=function(x){return Array.prototype.slice.call(x)};
var secs=arr(d.querySelectorAll('.c-section')).filter(function(s){return s.offsetHeight>0&&!s.closest('.hl_main_popup')});
if(!secs.length)return;
var bg=function(el){var c=getComputedStyle(el);return (c.backgroundColor&&!/rgba\\(0, 0, 0, 0\\)|transparent/.test(c.backgroundColor))||c.backgroundImage!=='none'||parseFloat(c.borderTopWidth)>0};
${on('stickyHeader') ? `// sticky header: a short first section (menu bar)
var head=secs[0];
if(head&&head.offsetHeight<=140&&head.querySelector('[id^="button-"],a')){head.classList.add('dtg-sticky');
 if(getComputedStyle(head).backgroundColor==='rgba(0, 0, 0, 0)'){var b=getComputedStyle(d.body).backgroundColor;head.style.backgroundColor=(b&&b!=='rgba(0, 0, 0, 0)')?b:'#fff'}
 var hs=function(){head.classList.toggle('dtg-scrolled',W.scrollY>8)};W.addEventListener('scroll',hs,{passive:true});hs();
}else head=null;` : 'var head=null;'}
if(reduce||!('IntersectionObserver' in W))return;
h.classList.add('dtg-fx');
var BLOCK='[id^="heading-"],[id^="sub-heading-"],[id^="paragraph-"],[id^="image-"],[id^="button-"],[id^="bulletList-"],[id^="svg-"],[id^="faq-"],[id^="custom-code-"]';
var content=secs.filter(function(s){return s!==head});
var heroSec=${on('heroIntro') ? 'content[0]' : 'null'};
// cards: boxes with their own background / border, narrower than their section
var cardsOf=function(sec){var sw=sec.offsetWidth;return arr(sec.querySelectorAll('.c-column,.c-row')).filter(function(c){return c.offsetWidth<sw*.9&&c.offsetHeight>16&&bg(c)})};
var targets=[];
content.forEach(function(sec){
 var cards=cardsOf(sec).filter(function(c,i,all){return !all.some(function(o){return o!==c&&o.contains(c)})});
 var blocks=arr(sec.querySelectorAll(BLOCK)).filter(function(b){return b.offsetHeight>0&&!cards.some(function(c){return c.contains(b)})&&!/script|style/i.test(b.tagName)});
 cards.concat(blocks).forEach(function(el){targets.push({el:el,sec:sec})});
});
${opts.heroIntro === 'own' ? `// hero animated by the page's own extras: left out of the effects
if(heroSec)targets=targets.filter(function(t){return t.sec!==heroSec});` : on('heroIntro') ? `// hero: texts in reading order, then tiles / images pop in
if(heroSec){var hx=targets.filter(function(t){return t.sec===heroSec});targets=targets.filter(function(t){return t.sec!==heroSec});
 var txt=hx.filter(function(t){return !/^(image|svg)-/.test(t.el.id)&&!t.el.querySelector('img,svg')}).map(function(t){return t.el}),
  tiles=hx.map(function(t){return t.el}).filter(function(e){return txt.indexOf(e)<0});
 txt.sort(function(a,b){return a.getBoundingClientRect().top-b.getBoundingClientRect().top});
 txt.forEach(function(e,i){e.classList.add('dtg-r');e.style.setProperty('--dtg-d',(.12+i*.09).toFixed(2)+'s')});
 tiles.forEach(function(e,i){e.classList.add('dtg-pop');e.style.setProperty('--dtg-d',(.35+((i*7)%tiles.length)*.045).toFixed(2)+'s')});
 // the hidden state is laid out first (forced style), then the play-in starts once fonts are ready
 var all=txt.concat(tiles);void d.body.offsetHeight;all.forEach(function(e){getComputedStyle(e).opacity});
 var go=function(){requestAnimationFrame(function(){all.forEach(function(e){e.classList.add('dtg-in')})})};
 (d.fonts&&d.fonts.ready?d.fonts.ready:Promise.resolve()).then(function(){setTimeout(go,60)});
}` : ''}
${on('reveal') ? `// reveal on scroll: what enters together comes in one after the other (left to right, top to bottom)
targets.forEach(function(t){var e=t.el;e.classList.add('dtg-r');if(/^image-/.test(e.id))e.classList.add('dtg-img');if(e.getBoundingClientRect().top<innerHeight*.92&&e.getBoundingClientRect().bottom>0){e.style.setProperty('--dtg-d','.05s');getComputedStyle(e).opacity;setTimeout(function(){e.classList.add('dtg-in')},80)}});
var io=new IntersectionObserver(function(es){
 var vis=es.filter(function(x){return x.isIntersecting}).map(function(x){return x.target});
 vis.sort(function(a,b){var ra=a.getBoundingClientRect(),rb=b.getBoundingClientRect();return Math.abs(ra.top-rb.top)>40?ra.top-rb.top:ra.left-rb.left});
 vis.forEach(function(e,i){e.style.setProperty('--dtg-d',Math.min(i,6)*.08+'s');e.classList.add('dtg-in');io.unobserve(e)});
},{rootMargin:'0px 0px -8% 0px',threshold:.12});
targets.forEach(function(t){if(!t.el.classList.contains('dtg-in'))io.observe(t.el)});
// safety: a fast scroll or a jump (menu link to a section) can pass blocks without the observer seeing them —
// every block already above the bottom of the screen is shown; at the end of the page, every block on screen (one
// right at the bottom can never rise above that line)
var sweep=function(){var end=W.scrollY+innerHeight>=d.documentElement.scrollHeight-4;arr(d.querySelectorAll('.dtg-r:not(.dtg-in),.dtg-pop:not(.dtg-in)')).forEach(function(e){if(e.getBoundingClientRect().top<innerHeight*(end?1:.92)){e.style.setProperty('--dtg-d','0s');e.classList.add('dtg-in');io.unobserve(e)}})};
var sq=0;W.addEventListener('scroll',function(){if(sq)return;sq=requestAnimationFrame(function(){sq=0;sweep()})},{passive:true});
W.addEventListener('load',function(){setTimeout(sweep,600)});` : ''}
${on('countUp') ? `// count up: a short text made of a number ("25 years")
arr(d.querySelectorAll('[id^="heading-"] .text-output,[id^="paragraph-"] .text-output')).forEach(function(t){
 var tx=t.textContent.trim(),m=/^(\\d{1,4})(\\s*\\D{0,10})$/.exec(tx);if(!m)return;
 var walker=d.createTreeWalker(t,NodeFilter.SHOW_TEXT),node;while((node=walker.nextNode())&&!/\\d/.test(node.nodeValue));if(!node)return;
 var n=+m[1],orig=node.nodeValue,done=false;
 var o=new IntersectionObserver(function(es){if(!es[0].isIntersecting||done)return;done=true;o.disconnect();var t0=performance.now();
  (function step(now){var p=Math.min(1,(now-t0)/1300),v=Math.round(n*(1-Math.pow(1-p,3)));node.nodeValue=orig.replace(/\\d+/,v);if(p<1)requestAnimationFrame(step)})(t0)},{threshold:.6});
 node.nodeValue=orig.replace(/\\d+/,'0');o.observe(t);
});` : ''}
${on('parallax') ? `// parallax: large photo backgrounds move slower than the page (computers only)
if(innerWidth>=1024){var px=arr(d.querySelectorAll('.c-section,.c-row,.c-column')).filter(function(e){var c=getComputedStyle(e);return /url\\(/.test(c.backgroundImage)&&e.offsetWidth>600&&e.offsetHeight>280});
 px.forEach(function(e){var u=/url\\(["']?([^"')]+)/.exec(getComputedStyle(e).backgroundImage)[1],im=new Image();im.onload=function(){
  var tick=function(){var r=e.getBoundingClientRect();if(r.bottom<0||r.top>innerHeight)return;var s=Math.max(r.width/im.width,r.height/im.height)*1.14,iw=im.width*s,ih=im.height*s,slack=ih-r.height,p=(r.top+r.height/2-innerHeight/2)/(innerHeight+r.height);
   e.style.backgroundSize=iw+'px '+ih+'px';e.style.backgroundPosition='center '+(-slack/2-p*slack*.9).toFixed(1)+'px'};
  W.addEventListener('scroll',function(){requestAnimationFrame(tick)},{passive:true});tick()};im.src=u})}` : ''}
})();`;
  return { css, js };
}
