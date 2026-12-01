/**
 * 如意品牌图形。
 *
 * 不同部署可以换 `assets/brand-mark.png`，但不要在界面里硬编码图形：抽屉标题、
 * 登录页主视觉、连接页与会话占位都从这里取，保证换皮只需要替换一张透明底 PNG。
 */
import { Image } from 'react-native'

import brandMark from '../../assets/brand-mark.png'

export function BrandMark({ size }: { size: number }) {
  return (
    <Image
      source={brandMark}
      style={{ width: size, height: size }}
      resizeMode="contain"
      accessible={false}
    />
  )
}
