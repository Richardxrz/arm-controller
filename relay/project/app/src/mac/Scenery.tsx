import {useId} from 'react'
import {type Look,collection,hasArt,studio} from '../appearance.ts'

// Same artwork for the card and the full window. No remote images or textures.
export function Scenery({look,dark,card=false}:{look:Look;dark:boolean;card?:boolean}){
  const name=look.wall
  const uid=useId().replace(/[^a-z0-9]/gi,'')
  const [a,b,c]=collection[name][dark?'dark':'light']
  const id=(i:string)=>uid+i
  const color=(i:string)=>'url(#'+id(i)+')'
  if(!dark&&!hasArt(look,dark))return card?<span className="mini-studio" aria-hidden="true"
    style={{background:studio(name,look.sky?look.wash:0)}}/>:null
  if(!look.sky)return null
  if(name==='sakura')return <div aria-hidden="true" className={card?'mini-sakura':'spring-sky focus-sky'}/>
  return <div className={'mac-art wall-'+name+(card?' mini-art':'')} aria-hidden="true">
    <svg viewBox="0 0 1200 660" preserveAspectRatio="none" focusable="false">
      <defs>
        <linearGradient id={id('cool')} x1="0" y1="0" x2=".16" y2="1">
          <stop stopColor={c}/><stop offset="1" stopColor={a} stopOpacity=".4"/>
        </linearGradient>
        <linearGradient id={id('ice')} x1=".25" y1="0" x2=".53" y2="1">
          <stop stopColor={dark?'#91d2ee':'#fbffff'}/><stop offset=".83" stopColor={b} stopOpacity="0"/>
        </linearGradient>
        <linearGradient id={id('glow')} x1=".06" y1=".29" x2=".83" y2=".64">
          <stop stopColor="#41b8d1"/><stop offset=".37" stopColor="#6cedca"/><stop offset=".68" stopColor="#718cff"/><stop offset="1" stopColor="#eb82db"/>
        </linearGradient>
        <linearGradient id={id('haze')} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={dark?'#6b6fbe':'#7ea6ff'} stopOpacity=".08"/><stop offset=".78" stopColor={b} stopOpacity=".72"/><stop offset="1" stopColor={a}/>
        </linearGradient>
        <linearGradient id={id('sable')} x1=".12" y1="0" x2=".92" y2=".39">
          <stop stopColor="#f8c586"/><stop offset=".61" stopColor={dark?'#b85b7a':'#d98879'}/><stop offset="1" stopColor={b}/>
        </linearGradient>
      </defs>
      {name==='glacier'&&<>
        <path d="M0 359 185 120 269 201 302 178 566 382 710 245 774 265 869 134 925 191 1032 88 1200 288V660H0Z" fill={color('cool')} opacity=".72"/>
        <path d="M0 359 185 120 155 246 129 238 87 321 77 293 0 468ZM185 120 249 297 229 241 291 268 302 178 269 201ZM614 369 869 134 799 277 759 257 735 327ZM845 343 1032 88 986 231 954 214 911 302Z" fill={color('ice')} opacity=".9"/>
        <path d="M0 193 191 388 310 307 452 438 598 379 702 465 957 306 1023 356 1200 192V660H0Z" fill={color('cool')} opacity=".69"/>
        <path d="M0 515 300 478 675 497 937 452 1200 480V660H0Z" fill={color('ice')} opacity=".52"/>
      </>}
      {name==='cedar'&&<>
        <path d="M-30 187Q91 86 245 253T540 322T810 290T1220 87V690H0Z" fill={color('cool')} opacity=".53"/>
        <path d="M0 335Q113 169 326 342T706 358Q881 211 982 248T1200 121V677H0Z" fill={color('cool')} opacity=".73"/>
        <path d="M0 452Q224 332 432 440T786 457T1200 229V680H0Z" fill={color('cool')}/>
        <path d="M0 506Q175 445 369 538T782 529T1200 353V680H0Z" fill={color('cool')} opacity=".55"/>
        <path d="M0 385Q112 289 323 378T727 364T1200 205" fill="none" stroke={a} strokeWidth="24" className="haze-line" opacity=".7"/>
      </>}
      {name==='dusk'&&<>
        <circle cx="838" cy="213" r="119" fill="#fff3c8" opacity={dark?.48:.76}/>
        <path d="M0 196C238 348 425 444 682 342S1007 126 1200 248V690H0Z" fill={color('sable')} opacity=".69"/>
        <path d="M0 396C318 102 561 508 765 420S1046 332 1200 312V680H0Z" fill={color('cool')} opacity=".64"/>
        <path d="M0 388C326 546 591 580 946 418Q1060 358 1200 475V700H0Z" fill={color('sable')} opacity=".56"/>
        <path d="M0 528C383 585 481 350 871 480Q1065 534 1220 532V704H0Z" fill={color('cool')} opacity=".68"/>
      </>}
      {name==='aurora'&&<>
        <rect width="1200" height="660" fill={a} opacity=".68"/>
        <path d="M-120 564C270 436 216 35 447 103S620 635 936 144L1312 -99" fill="none" stroke={color('glow')} strokeWidth="105" opacity=".6" className="northern-light"/>
        <path d="M-82 474C224 433 315 72 439 94S640 502 902 162L1233 -121V-62C957 183 845 497 653 375S456 -33 316 218S81 507 -82 550Z" fill={color('glow')} opacity=".4"/>
        <path d="M-80 418C202 496 386 -123 489 138S627 555 905 220Q1049 30 1260 27" stroke={color('glow')} strokeWidth="2" opacity=".56" fill="none"/>
        {Array.from({length:30},(_,i)=><circle key={i} cx={(i*241+13*i*i)%1199} cy={(i*139+7*i*i)%480} r={i%4===0?1.7:.8} fill="#fff" opacity={.32+(i%3)*.2}/>)}
      </>}
      {name==='graphite'&&Array.from({length:20},(_,n)=><path key={n}
        d={'M-90 '+(115+n*15)+' C226 '+(572+n*7)+' 439 '+(688+n*4)+' 720 '+(340+n*15)+' S1065 '+(-38+n*5)+' 1266 '+(46+n*15)}
        fill="none" stroke={c} strokeWidth={n%4===0?2.5:1} opacity={dark?.82:.68}/>)}
    </svg>
  </div>
}
