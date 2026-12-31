import {presetIds,layoutTitles} from '../layout.ts'
import {Blocks,Video,Gauge,ScanLine,Gamepad2,FileChartColumn,Activity,Box,ChevronLeft,Command,Settings2,Workflow,ChartNoAxesCombined,Layers,History,Palette,Search,SunMoon,PanelsTopLeft,Grid2X2,Cable,Rotate3D,Move3D,Hand,PanelTop,Upload,Sun,Monitor,MousePointer2,FolderOpen,type LucideIcon} from 'lucide-react'
import {collection,skies} from '../appearance.ts'
import {joints} from '../signal.ts'

export type RunCommand=(id:string)=>void
export type Action={id:string;name:string;group:string;tags:string;icon:LucideIcon}
export const toolKeys=['theme','spot','prefs','dark','grid','health','performance','layout','gesture','edit','project','inputs'] as const
export type Tool=typeof toolKeys[number]
export const defaultBar:Tool[]=['spot','theme','dark','prefs']
export const entry=(id:string,name:string,group:string,tags:string,icon:LucideIcon):Action=>({id,name,group,tags,icon})
export const tools:Record<Tool,Action>={
  inputs:entry('inputs','输入观察','设备中心','只读 摇杆 手柄 观察 多输入 游戏控制器 Gamepad joystick HID',Gamepad2),
  project:entry('project','项目与存档','文件','保存 导出项目 另存为 分享 隐藏文字 分享前检查 备份 自动存档 恢复 打开文件 project save relay file',FolderOpen),
  spot:entry('spot','全局搜索','工具','聚焦 聚合 spotlight search find 查找',Search),
  theme:entry('theme','主题库','外观','换肤 风格 外观 皮肤 配色 主题 外观颜色 库 玻璃 液态 高光 透明度 背景色 theme palette color glass',Palette),
  prefs:entry('prefs','工作台设置','工具','设置 偏好 preferences settings',Settings2),
  dark:entry('dark','切换主题','外观','白天 黑夜 夜间 日间 浅色 深色 light dark',SunMoon),
  grid:entry('grid','地面网格','视图','参考线 grid',Grid2X2),
  layout:entry('layout','工作台布局','工作台','工作空间 个人布局 保存预览 收藏 面板 位置 尺寸 拖拽 布局 layout workspace',PanelsTopLeft),
  health:entry('health','采样诊断','工具','采样率 延迟 统计 接收 诊断 health hz',Activity),
  performance:entry('performance','画面性能','工具','帧率 卡顿 帧间隔 优化 渲染 流畅 自动 精细 画质 fps performance',Gauge),
  gesture:entry('gesture','手势设置','视图','触控板 鼠标 缩放 旋转 gestures trackpad',Hand),
  edit:entry('edit','自定义工具栏','工具','按钮 排序 隐藏 导航 拖动 toolbar bar',PanelTop)
}
export const apple=typeof navigator!=='undefined'&&/Mac|iPhone|iPad|iPod/i.test(navigator.platform)
export const combo=apple?'⌘ K':'Ctrl K'
export const toolKey='relay.toolbar.v1'
export function parseTools(raw:unknown):Tool[]{
  if(!Array.isArray(raw))return defaultBar
  const valid=raw.filter(id=>toolKeys.includes(id))
  const list=[...new Set(valid)] as Tool[]
  return list.length?list.slice(0,5):defaultBar
}
export function readTools(){
  try{return parseTools(JSON.parse(localStorage.getItem(toolKey)||'null'))}catch{return defaultBar}
}
export function actions(dark:boolean):Action[]{
  const group='打开页面'
  return [
    tools.theme,tools.project,entry('evidence','参数来源','文件','可信度 实测 估算 参数依据 资料 待核对 evidence',FileChartColumn),
    entry('library','模型库',group,'CAD 预览 URDF STEP STL library models 模型库 mxk',Box),
    entry('mapping','输入映射',group,'键盘 鼠标 键位 配置 方案 按键 绑定 key mapping',Workflow),
    entry('playback','数据回放',group,'录制 记录 replay CSV playback 历史 曲线',History),
    entry('devices','设备中心',group,'输入 源 设备 devices STM32 ESP32',Cable),
    entry('home','工作台',group,'主界面 首页 home dashboard',PanelsTopLeft),
    entry('versions','版本与更新','工具','下载 包 官方版本 软件更新 交接信息 版本清单 兼容 Mac Windows Qt version update release about',Monitor),
    entry('center','控制中心','工具','状态岛 灵动岛 控制中心 panel',Command),
    tools.inputs,
    entry('extensions','扩展中心','设备中心','只读 卡片 扩展 插件 扩充 环境 温度 湿度 光照 模板 自定义 统计 图表 extension relayext plugin',Blocks),
    entry('video','视频观察','设备中心','视频 摄像 录像 合成画面 短片 相机 本地 回看 video camera mp4 webm',Video),
    entry('sync','联合回放','数据回放','多机 多来源 协作 同步 对时 环境日志 参考源 导入 交接包 读数 时钟漂移 relaycoop sync',ChartNoAxesCombined),
  entry('diagnostics','采集诊断','设备中心','采集快照 导入快照 导出快照 异常定位 时间 序号 只读 采样 到达间隔 抖动 relayio diagnostics jitter',ScanLine),
    entry('controller','自定义控制器','设备中心','串口接收 串口诊断 STM32 ESP32 传感器 串行 自定义设备 串口日志 UART USB CDC Serial COM',Cable),
    entry('logs','数据日志','设备中心','多源 输入 信号 曲线 传感器 采样 时间戳 只读 CSV 诊断 STM32 ESP32 log',FileChartColumn),
    tools.prefs,tools.layout,tools.performance,tools.health,tools.edit,
    ...presetIds.map(key=>entry('layout:'+key,layoutTitles[key]+'布局','工作台','布局 工作空间 '+key,PanelsTopLeft)),
    entry('layout:reset','还原默认布局','工作台','恢复 面板 默认 重置',PanelsTopLeft),
    {...tools.dark,name:dark?'切换至浅色':'切换至深色'},
    entry('importModel','导入模型','模型库','打开 拖入 文件 STEP STL URDF import',Upload),
    entry('importClip','导入 CSV / 片段','数据回放','完整片段 录制 导入历史动作 回放 import csv relayclip',FolderOpen),
    entry('mode','查看模拟环境','工具','数据来源 环境 模拟',Monitor),
    ...joints.map((name,i)=>entry('j:'+i,'J'+i+'  '+name,'关节检查器','关节 检查器 定位 电机 轴 '+(i+1)+' joint',Move3D)),
    ...['写实模式','工程模式','透视模式','线框模式'].map(view=>entry('view:'+view,view,'显示模式','材质 外壳 轮廓 网格 透明 model wireframe xray',Layers)),
    ...['斜视','正视','侧视','俯视','居中适配','重置视角','放大视图'].map((view,i)=>entry('view:'+view,view,'模型视图','镜头 摄像机 视角 视图 camera '+['iso','front','side','top','center','reset','full'][i],Rotate3D)),
    tools.gesture,tools.grid,
    entry('marks','关节标注','视图','标记 标注 label',Layers),
    entry('coords','末端坐标','视图','坐标 XYZ',MousePointer2),
    entry('reduce','减少动效','外观','动画 过渡 motion',ChevronLeft),
    entry('sky','主题背景','外观','壁纸 风景 天空 背景图案 background',Sun),
    ...skies.map(s=>entry('wall:'+s,collection[s].name,'预览主题','颜色 '+s+' '+collection[s].desc,Palette)),
    entry('wave','暂停或继续波形','工作台','冻结 暂停 曲线 恢复 wave',ChartNoAxesCombined)
  ]
}
const clean=(t:string)=>t.toLowerCase().normalize('NFKC').replace(/[\s._-]+/g,'')
export function matching(items:Action[],q:string,history:string[]){
  const query=clean(q)
  if(!query){
    const options=history.map(id=>items.find(x=>x.id===id)).filter((v):v is Action=>!!v)
    return [...options,...items.filter(x=>!options.includes(x))]
  }
  return items.map(x=>{
    const label=clean(x.name)
    const rank=label===query?0:label.startsWith(query)?1:label.includes(query)?2:clean(x.tags).includes(query)?3:
      clean(x.group).includes(query)?4:clean(x.id)===query?5:6
    return {x,rank}
  }).filter(v=>v.rank<6).sort((a,b)=>a.rank-b.rank).map(v=>v.x)
}
