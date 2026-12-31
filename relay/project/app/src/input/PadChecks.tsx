import {useState} from 'react'
import {ChevronDown,ListChecks} from 'lucide-react'
import {activitySpan,type PadTrace} from './pad.ts'

export function PadChecks({data,canRead}:{data:PadTrace|null;canRead:boolean}){
  const [open,setOpen]=useState(false)
  const row=data?.latest
  const axes=data?.axisActivity
  const buttons=data?.keyActivity
  const ready=!!data?.size
  const denied=data?.reason==='denied'
  const checked=data?.total||data?.live||data?.reason==='idle'
  const available=!canRead?'未提供接口':denied?'访问受限':checked?'接口可用':'接口已提供'
  const status=ready?[axes,buttons].map((a,i)=>a?.seen.length?a.count+'/'+a.seen.length+(i?' 键':' 轴'):'').filter(Boolean).join(' · '):''
  const summary=ready?(row?'本次活动 ':'上次活动 ')+status:available+(data?.live?' · 等待输入':!data&&canRead?' · 尚未读取':'')
  const connection=!canRead?'此环境缺少手柄接口。仍可体验示例或查看已有日志。':
    denied?'当前环境不允许访问手柄。请检查浏览器或应用的访问权限。':
    row?'手柄 '+(row.slot+1)+' · '+(row.standard?'标准布局':'原始布局')+(row.limited?' · 已截取部分通道':''):
    data?.live?'在当前窗口按一下手柄键。30 秒内未发现设备将停止等待。':
    data?.reason?'观察已停止。确认连接与窗口焦点后，手动'+(ready?'重新观察。':'开始观察。'):
    '连接手柄，选择「开始观察」后按一下手柄键。'
  return <div className="pad-checks">
    <button className="pad-check-title" aria-label="兼容性检查" aria-expanded={open}
      aria-controls="pad-check-list" onClick={()=>setOpen(v=>!v)}>
      <ListChecks size={17}/>兼容性检查<small>{summary}</small><ChevronDown size={14}/>
    </button>
    <dl id="pad-check-list" hidden={!open}>
      <div><dt>手柄接口</dt><dd>Gamepad · {available} · {connection}</dd></div>
      <div><dt>摇杆活动</dt><dd>
        {ready?axes?.seen.length?axes.count+' / '+axes.seen.length+' 轴有变化。':'当前布局没有轴。':'请依次拨动摇杆。'}
        {(!ready||!!axes?.seen.length)&&'原值变化达到 '+activitySpan+' 即标记，预览死区不影响判断。'}
      </dd></div>
      <div><dt>按键活动</dt><dd>
        {ready?buttons?.seen.length?buttons.count+' / '+buttons.seen.length+' 键有活动。':'当前布局没有按键。':'请依次按下并松开按键。'}
        {(!ready||!!buttons?.seen.length)&&'检测按下状态或至少 '+activitySpan+' 的压力变化。'}
      </dd></div>
      <div><dt>观察说明</dt><dd>
        {row?row.stamp===null?'设备未提供有效时间戳。':'时间戳已更新 '+data?.updates+' 次。':''}
        活动按整次观察累计。静止或未报告时间戳时也可能正常工作。
      </dd></div>
    </dl>
  </div>
}
