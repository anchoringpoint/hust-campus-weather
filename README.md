<div align="center">
  <img src="app/icon-192.png" width="72" alt="华科天气图标">
  <h1>华科天气</h1>
  <p>在 Windows 11 任务栏看洪山实时气温，单击展开华科主校区天气。</p>
  <p><a href="../../releases/latest"><strong>下载 Windows x64 安装包</strong></a> · <a href="#安装">安装步骤</a></p>
</div>

<p align="center">
  <img src="assets/preview.png" width="580" alt="华科天气小窗，显示逐小时温度曲线和每日高低温趋势">
</p>

## 功能

| 入口 | 内容 |
| --- | --- |
| 看一眼任务栏 | 洪山天气图标和实时温度 |
| 悬停在温度上 | 风、湿度、空气质量、气象预警和近日天气 |
| 单击温度 | 无地址栏的天气小窗，逐小时曲线支持横向拖动，包含天气图标和日出日落 |
| 向右滑动日预报 | 打开小窗即加载 15 天，接近末尾时追加到最多 30 天。第 16 天起标为趋势参考 |
| 配置和风天气后 | 小窗显示未来 0～2 小时预计降水起止时间，Windows 登录时和每小时执行雨雪提醒 |

任务栏使用 TrafficMonitor Lite 和 WeatherPro。小窗使用 Edge 的独立应用模式，使用独立配置并禁用扩展。关闭小窗后，专用于小窗的浏览器和本地网页服务会退出。

## 安装

需要 **Windows 11 x64** 和 **Microsoft Edge**。首次缺少 Microsoft Visual C++ x64 运行库时，安装程序会请求管理员授权。

1. 在 [发布页](../../releases/latest) 下载 `HustCampusWeather-Windows-x64.zip`，并解压整个压缩包。
2. 双击 **Install.cmd**。直接回车即可跳过和风天气配置，使用中国天气网。
3. 单击任务栏里的洪山温度，打开小窗。日预报可以拖动，也可以用右箭头翻页。

发布包包含固定版本的 TrafficMonitor Lite、WeatherPro 和便携 Node.js。安装程序会校验这些安装包的 SHA-256。直接从仓库源代码安装时，安装程序会从上游下载相同版本。

默认安装到 `%LOCALAPPDATA%\Programs\HustCampusWeather`，并为当前账户启用任务栏天气登录自启动。TrafficMonitor 一次只运行一个实例。已有实例正在运行时，先退出它，再运行本安装程序。

## 和风天气

安装时可填写自己的 **API Host** 和 **API Key**。Host 填控制台显示的域名，密钥在输入时隐藏。以后也可运行安装程序补充配置。

小窗打开时查询分钟级降水，开启期间每 5 分钟更新。提醒脚本每小时查询，检查未来 5 小时的天气现象和降水概率，遇到新一轮降水或强度升级时提醒。分钟级开始和停止提示采用独立去重。

配置保存在安装目录内的 `qweather.json`。密钥只由本机脚本和小窗的本地服务读取。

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

- **天气位置**　武汉市洪山区华中科技大学主校区，经度 114.41、纬度 30.51。实时天气、逐小时和日预报取自中国天气网洪山站 `101200113`。 [洪山天气](https://www.weather.com.cn/weather1dn/101200113.shtml) · [洪山长期预报](https://www.weather.com.cn/weather40dn/101200113.shtml)
- **分钟级降水**　使用和风天气未来 2 小时、每 5 分钟一档的预报。界面上的起止时间为预测值。 [和风天气分钟级降水](https://dev.qweather.com/docs/api/minutely/minutely-precipitation/)
- **任务栏组件**　[TrafficMonitor 1.86 Lite](https://github.com/zhongyang219/TrafficMonitor/releases/tag/V1.86) · [TrafficMonitor 许可](bridge/TrafficMonitor-LICENSE.txt) · [WeatherPro 1.5.1](https://github.com/Haojia521/TMP-WeatherPro/releases/tag/v1.5.1) · [WeatherPro 许可](bridge/WeatherPro-LICENSE.txt)
