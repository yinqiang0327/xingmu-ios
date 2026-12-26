import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/noto-sans-sc'
import './styles/index.css'
import './app.css'
import { App } from './App'
import { applyCachedAccent } from './theme'

// 第一帧就得是用户上次用的主题：启动页的星标、字标、整屏底色都吃这套变量。
// 账号设置是异步拉回来的，只等它的话第二次启动会先闪一帧默认金。
applyCachedAccent()

createRoot(document.getElementById('root')!).render(<App />)
