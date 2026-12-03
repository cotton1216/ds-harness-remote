// 本地化换皮的应用显示名。
//
// Android 的桌面名称来自 values/strings.xml 的 app_name，而 Expo 默认用
// app.json 的 name 生成它。为了不让中文名去决定 Gradle 工程、模块与产物命名，
// 这里保留 ASCII 的 name，只覆盖 app_name。
const { AndroidConfig, withStringsXml } = require('expo/config-plugins')

const DISPLAY_NAME = '如意AI'

module.exports = config => withStringsXml(config, config => {
  config.modResults = AndroidConfig.Strings.setStringItem(
    [{ _: DISPLAY_NAME, $: { name: 'app_name', translatable: 'false' } }],
    config.modResults,
  )
  return config
})
