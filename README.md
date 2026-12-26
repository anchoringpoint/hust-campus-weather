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
| 单击温度 | 打开无地址栏的天气小窗。逐小时曲线从现在开始显示，向左看过去 24 小时实况，向右看未来 24 小时预报 |
| 滑动日期曲线 | 默认从今天显示 15 天。向左查看过去 3 天，向右可看未来最多 30 天。第 16 天起标为趋势参考 |
| 配置和风天气后 | 小窗补齐缺失的逐小时预报，显示未来 0～2 小时预计降水起止时间，Windows 登录时和每小时执行雨雪提醒 |

逐小时历史来自中国天气网的整点观测。每格直接显示降水量，选择整点可查看湿度和风况。小窗打开时和每小时计划任务运行时，会留存实况天气现象。已有记录的时段显示对应天气图标，其余时段用水滴标记降水状态。点击「回到现在」或「回到今天」可分别复位两条曲线。

过去 3 天显示历史高低温和降水情况，实况缺失时可使用同一日期的留存预报。曲线下方的详情会标明来源。

任务栏使用 TrafficMonitor Lite 和 WeatherPro。小窗使用 Edge 的独立应用模式，使用独立配置并禁用扩展。关闭小窗后，专用于小窗的浏览器和本地网页服务会退出。

## 安装

需要 **Windows 11 x64** 和 **Microsoft Edge**。首次缺少 Microsoft Visual C++ x64 运行库时，安装程序会请求管理员授权。

1. 在 [发布页](../../releases/latest) 下载 `TaskbarWeather-Windows-x64.zip`，并解压整个压缩包。
2. 双击 **Install.cmd** 完成安装。
3. 在小窗选择「自动定位」或「手动选择」。以后可随时点「更换位置」切换。

发布包包含固定版本的 TrafficMonitor Lite、WeatherPro 和便携 Node.js。安装程序会校验这些安装包的 SHA-256。直接从仓库源代码安装时，安装程序会从上游下载相同版本。

默认沿用 `%LOCALAPPDATA%\Programs\HustCampusWeather`，并为当前账户启用任务栏天气登录自启动。升级旧版时，关闭天气小窗后运行新安装包，安装程序会继承已选位置和配置。若同时使用了单独安装的 TrafficMonitor，请先退出该实例。

## 位置设置

- **自动定位**　允许 Windows 桌面应用访问位置后，点击「定位并使用」。小窗使用 Wi-Fi、卫星或蜂窝定位，忽略 IP 定位。首次下载和风天气公开区县目录后，在本机匹配附近的气象站。再次打开小窗时刷新位置，定位失败则沿用上次的位置。 [Windows 位置设置](https://support.microsoft.com/zh-cn/windows/privacy/windows-location-service-and-privacy) [区县目录](https://github.com/qwd/LocationList)
- **手动选择**　搜索城市或区县后点「使用此位置」。可以在展开项中填写显示名称和经纬度。旧版保存的位置按手动模式使用。

## 和风天气

在天气小窗点击「和风天气设置」，展开「API 配置教程」。配置完成后，小窗会刷新分钟级降水预报，并使用该凭据查询雨雪提醒所需的数据。

1. 登录和风天气开发控制台。在「项目管理」中选择已有项目，或点击「创建项目」，填写项目名称并保存。 [开发控制台](https://console.qweather.com/) [项目管理文档](https://dev.qweather.com/docs/configuration/project-and-key/)
2. 进入项目，在凭据区域点击「添加凭据」，认证方式选择 **API KEY**。填写名称并保存，然后从凭据详情复制生成的密钥。 [API Key 文档](https://dev.qweather.com/docs/configuration/authentication/)
3. 在控制台打开「设置」，复制 **API Host**。请使用控制台显示的完整专属域名。 [API Host 文档](https://dev.qweather.com/docs/configuration/api-host/)
4. 回到天气小窗，分别填入 **API Host** 和 **API Key**，点击「验证并保存」。如果输入框提示「已保存，输入新密钥可更换」，可直接使用已保存的配置。

如果验证失败，请核对 API Host 和 API Key 是否来自同一开发者账号。若设置过 API 限制，请确认已允许逐小时预报（天气预报 v1）和分钟级降水。需要为所选城市匹配经纬度时，也要允许城市查询。 [凭据安全限制](https://dev.qweather.com/docs/configuration/project-and-key/)

小窗打开时查询分钟级降水，开启期间每 5 分钟更新。提醒脚本每小时查询，检查未来 5 小时的天气现象和降水概率，遇到新一轮降水或强度升级时提醒。分钟级开始和停止提示采用独立去重。

在同一设置页可点击「预览雨雪提醒」查看当前会触发的提醒，或点击「发送测试通知」检查 Windows 通知。密钥保存在本机。和风天气会尝试为所选城市匹配坐标，也可在「更换位置」中填写具体经纬度。

## 本地构建

使用 [Zig 0.15.2](https://ziglang.org/download/) 可重新构建任务栏联动插件。安装发布包时无需构建。

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\bridge\Build.ps1 -ZigPath C:\Tools\zig\zig.exe
```

修改插件后，将构建输出的 SHA-256 更新到 `dependencies.json` 中的 `bridgeSha256`。脚本安装支持 `-SkipQWeather`、`-SkipStartup`、`-NoLaunch` 和 `-InstallRoot`。

## 数据与组件

- **天气位置**　实时天气、逐小时和日预报均按所选位置查询中国天气网。小窗打开时先显示本地缓存，按需更新。窗口可见时每 5 分钟刷新实况与逐小时预报，日预报缓存 30 分钟。 [中国天气网](https://www.weather.com.cn/)
- **逐小时补齐**　配置和风天气后，未来 6 个整点优先采用和风天气 v1，第 7 个整点起优先采用中国天气网。任一来源缺测时，按相同时间使用另一来源补齐。若两者均缺失，可使用同一位置、同一整点的近期缓存。 [和风天气逐小时预报](https://dev.qweather.com/docs/api/weather/weather-hourly-forecast/)
- **分钟级降水**　使用和风天气未来 2 小时、每 5 分钟一档的预报。界面上的起止时间为预测值。 [和风天气分钟级降水](https://dev.qweather.com/docs/api/minutely/minutely-precipitation/)
- **任务栏组件**　[TrafficMonitor 1.86 Lite](https://github.com/zhongyang219/TrafficMonitor/releases/tag/V1.86) · [TrafficMonitor 许可](bridge/TrafficMonitor-LICENSE.txt) · [WeatherPro 1.5.1](https://github.com/Haojia521/TMP-WeatherPro/releases/tag/v1.5.1) · [WeatherPro 许可](bridge/WeatherPro-LICENSE.txt)
