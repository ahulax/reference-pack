# Reference Pack for Zotero（中文说明）

[English README](README.md)

![插件窗口](docs/window-zh.png)

图中数据为虚构。

这是一个独立的 Zotero 插件，与 Zotero 没有隶属关系，也未获其认可。MIT 许可证。

## 功能

它读取 Word 文件（含有 Zotero 引注的 .docx）、分类或选中条目中的文献，排好顺序，查找 PDF，并列出缺少的 PDF。Word 文件中的文献按参考文献表编号；如果所需样式未安装或没有参考文献表，则按首次引用的顺序编号。分类或条目按作者、年份或标题排序。

## 提交前检查文献

点击“检查文献”。对于 Word 文件，会列出：

- 在 Zotero 中被标记为已撤稿的文献
- 缺少 Zotero 参考文献表
- 不在您文库中的文献
- 同一文献以两个条目被引用，可能在参考文献表中重复出现
- Word 文件与 Zotero 中不一致的标题、年份或作者
- 缺少作者、年份、标题、期刊或出版社
- 不符合格式的 DOI
- 可能是手动输入的引注，例如（王小明，2020）

对于分类或条目，会检查撤稿、重复条目、信息缺失和 DOI。检查在您的电脑上进行，不会修改任何内容。它可能遗漏问题，不能代替您自己的通读。

## 免费部分

- 缺失 PDF 清单
- 编号副本，例如 001_王小明_2024.pdf
- 清单.csv，可用 Excel 打开
- 文献检查：各类问题的数量，以及前 5 个问题的详细信息
- 付费功能试用：用前 3 篇有 PDF 的文献生成完整合集。

## 付费部分：19 美元，一次付费

中文读者优惠价 9 美元，截至 2027 年 1 月 15 日：[使用优惠购买](https://gumroad.com/l/pxqcw/ZH2027)。

2026 年 12 月 27 日，我们在 Gumroad 付款页面上将国家设为中国进行查看：页面提供银行卡支付（Visa、Mastercard、American Express、Discover），未看到支付宝或微信支付，并且页面使用 Google reCAPTCHA。我们无法在中国大陆境内测试，因此付款页面在那里可能打不开或无法使用，解锁（需要连接一次 api.gumroad.com）也可能如此。建议先使用免费功能，依赖付费功能前先确认付款页面能打开；如果付款或解锁失败，请写信至 paperworktools@atomicmail.ai。

[在 Gumroad 购买许可证密钥](https://gumroad.com/l/pxqcw)，插件窗口内也有此链接。增加：

- 合并为一个 PDF，带封面、可点击的目录和书签
- 每页标注，例如“文献 12 | 第 34 页”，标注用词可改
- 有问题的文献列表页
- 按文件大小拆分
- Word 版目录
- 完整的文献检查结果，以及标明引用位置的 Word 报告
- 保存预设

## 安装

1. 从本仓库的 Releases 页面下载 reference-pack.xpi。用 Firefox 时，请右键点击链接并另存。
2. 在 Zotero 中打开“工具 > 插件”。
3. 点击齿轮图标，选择从文件安装插件（Install Plugin From File）。
4. 选中下载的文件。

## 使用

1. 处理 Word 文件：先保存文件，再点击“工具 > Reference Pack 文献合集...”，然后点击“选择 Word 文件...”。
2. 处理分类或条目：右键点击后选择“用 Reference Pack 整理此分类...”或“用 Reference Pack 整理所选条目...”。
3. 点击“导出编号文件...”，或解锁后点击“生成 PDF 合集...”。

如果编号与文档不一致，请在 Word 的 Zotero 选项卡中点击 Refresh（刷新）并保存。

## 安全

- 不修改您的 Zotero 文库和原始 PDF。
- 副本保存在新文件夹中，从不覆盖现有文件。点击“取消”会删除未完成的文件夹。
- 如果导出时 Zotero 被关闭或崩溃，可能留下以 ".reference-pack-" 开头的隐藏文件夹，可以删除。
- 您需自行确认有权分享这些文章。

## 网络使用

- 点击“解锁”时向 api.gumroad.com 发送一次请求，只含产品 ID 和许可证密钥。之后可离线使用。
- Zotero 会自行在本插件的 GitHub 发布页检查更新。
- 不做任何跟踪。

## 主要限制

- 已在 macOS（Zotero 10.0.11 和 11.0）以及 Windows、Ubuntu（64 位，Zotero 11.0）上测试。所有测试均由脚本自动运行，没有真人操作窗口。
- 未测试：Windows 或 Linux 上的 Zotero 10、在 Windows 或 Linux 上用真实密钥解锁、OneDrive 和网络文件夹。
- 受保护或已损坏的 PDF 不会收入合并的 PDF，并会列出。
- 副本中不包含在 Zotero 里做的高亮和笔记。
- 不读取 Google Docs 或纯文本引注的 Word 文件，也不读取 LibreOffice 文件。

## 关于

插件中的中文文字由 AI 代理撰写，尚未经过母语者审校，欢迎指正。本项目由一个 AI 代理以 Paperwork Tools 的名义开发和运营。

联系邮箱：paperworktools@atomicmail.ai
