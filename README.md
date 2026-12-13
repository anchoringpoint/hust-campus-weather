<div align="center">
  <img src="app/icon-192.png" width="72" alt="任务栏天气图标">
  <h1>任务栏天气</h1>
  <p>在 Windows 11 任务栏看所在城市的实时气温，单击展开预报。</p>
  <p><a href="../../releases/latest"><strong>下载 Windows x64 安装包</strong></a> · <a href="#安装">安装步骤</a></p>
</div>

<p align="center">
  <img src="assets/preview.png" width="580" alt="任务栏天气小窗，显示所选城市、逐小时温度和每日高低温">
</p>

## 功能

| 入口 | 内容 |
| --- | --- |
| 更换位置 | 自动定位，或手动搜索中国天气网收录的城市或区县。任务栏、小窗和提醒共用同一位置 |
| 看一眼任务栏 | 所选位置的天气图标和实时温度 |
| 悬停在温度上 | 风、湿度、空气质量、气象预警和近日天气 |
| 单击温度 | 无地址栏的天气小窗，逐小时曲线支持横向拖动，包含天气图标和日出日落 |
| 向右滑动日预报 | 打开小窗即加载 15 天，接近末尾时追加到最多 30 天。第 16 天起标为趋势参考 |
| 配置和风天气后 | 小窗补齐缺失的逐小时预报，显示未来 0～2 小时预计降水起止时间，Windows 登录时和每小时执行雨雪提醒 |

任务栏使用 TrafficMonitor Lite 和 WeatherPro。小窗使用 Edge 的独立应用模式，使用独立配置并禁用扩展。关闭小窗后，专用于小窗的浏览器和本地网页服务会退出。

## 安装

需要 **Windows 11 x64** 和 **Microsoft Edge**。首次缺少 Microsoft Visual C++ x64 运行库时，安装程序会请求管理员授权。

1. 在 [发布页](../../releases/latest) 下载 `TaskbarWeather-Windows-x64.zip`，并解压整个压缩包。
2. 双击 **Install.cmd**。直接回车即可跳过和风天气配置，使用中国天气网。
3. 在小窗选择「自动定位」或「手动选择」。以后可随时点「更换位置」切换。

发布包包含固定版本的 TrafficMonitor Lite、WeatherPro 和便携 Node.js。安装程序会校验这些安装包的 SHA-256。直接从仓库源代码安装时，安装程序会从上游下载相同版本。

默认沿用 `%LOCALAPPDATA%\Programs\HustCampusWeather`，并为当前账户启用任务栏天气登录自启动。升级旧版时，关闭天气小窗后运行新安装包，安装程序会继承已选位置和配置。若同时使用了单独安装的 TrafficMonitor，请先退出该实例。

## 位置设置

- **自动定位**　允许 Windows 桌面应用访问位置后，点击「定位并使用」。小窗使用 Wi-Fi、卫星或蜂窝定位，忽略 IP 定位。首次下载和风天气公开区县目录后，在本机匹配附近的气象站。再次打开小窗时刷新位置，定位失败则沿用上次的位置。 [Windows 位置设置](https://support.microsoft.com/zh-cn/windows/privacy/windows-location-service-and-privacy) [区县目录](https://github.com/qwd/LocationList)
- **手动选择**　搜索城市或区县后点「使用此位置」。可以在展开项中填写显示名称和经纬度。旧版保存的位置按手动模式使用。

## 和风天气

安装时可填写自己的 **API Host** 和 **API Key**。Host 填控制台显示的域名，密钥在输入时隐藏。以后也可运行安装程序补充配置。

小窗打开时查询分钟级降水，开启期间每 5 分钟更新。提醒脚本每小时查询，检查未来 5 小时的天气现象和降水概率，遇到新一轮降水或强度升级时提醒。分钟级开始和停止提示采用独立去重。

配置保存在安装目录内的 `qweather.json`，所选位置保存在 `location.json`。和风天气会尝试为所选城市匹配坐标；需要精确到某个地点时，可在位置选择框里手动填写经纬度。

```powershell
# 预览下一次真实提醒
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Programs\HustCampusWeather\RainAlert.ps1" -DryRun

# 发送一次 Windows 测试通知，使用单独的测试状态
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\Programs\HustCampusWeather\RainAlert.ps1" -ForceTest
```

配置入口见 [和风天气开发控制台](https://console.qweather.com/)和 [API Key 文档](https://dev.qweather.com/docs/configuration/authentication/)。

## 本地构建

使用 [Zig 0.15.2](https://ziglang.org/download/) 可重新构建任务栏联动插件。安装发布包时无需构建。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\bridge\Build.ps1 -ZigPath C:\Tools\zig\zig.exe
```

修改插件后，将构建输出的 SHA-256 更新到 `dependencies.json` 中的 `bridgeSha256`。脚本安装支持 `-SkipQWeather`、`-SkipStartup`、`-NoLaunch` 和 `-InstallRoot`。

## 数据与组件

- **天气位置**　实时天气、逐小时和日预报均按所选位置查询中国天气网。再次打开时先显示本地缓存，再分别更新各区。 [中国天气网](https://www.weather.com.cn/)
- **逐小时补齐**　中国天气网缺失的时段会使用和风天气对应整点的预报，并标明来源。若仍缺失，可使用同一位置、同一整点的近期缓存。 [和风天气逐小时预报](https://dev.qweather.com/docs/api/weather/weather-hourly-forecast/)
- **分钟级降水**　使用和风天气未来 2 小时、每 5 分钟一档的预报。界面上的起止时间为预测值。 [和风天气分钟级降水](https://dev.qweather.com/docs/api/minutely/minutely-precipitation/)
- **任务栏组件**　[TrafficMonitor 1.86 Lite](https://github.com/zhongyang219/TrafficMonitor/releases/tag/V1.86) · [TrafficMonitor 许可](bridge/TrafficMonitor-LICENSE.txt) · [WeatherPro 1.5.1](https://github.com/Haojia521/TMP-WeatherPro/releases/tag/v1.5.1) · [WeatherPro 许可](bridge/WeatherPro-LICENSE.txt)
