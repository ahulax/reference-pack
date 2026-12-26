# Reference Pack for Zotero

[简体中文说明](README-zh.md)

An independent plugin for Zotero. It is not affiliated with or endorsed by Zotero. MIT license.

Export the PDFs of the sources you cite, numbered and in order, or merged into one PDF with an index (paid).

It takes the sources cited in a Word file, a collection, or selected items, puts them in order, finds the PDFs and lists what is missing. A Word file must be a .docx with live Zotero citations.

![The plugin window](docs/window.png)

![Cover, index and a stamped page](docs/pack.png)

The data in these images is invented.

## Order

- Word file: sources get the numbers of its bibliography, as set by the citation style.
- If that style is not installed in Zotero, or has no bibliography, they are numbered by first citation.
- Collection or items: sorted by author, year or title.

## Languages

- The window, the messages and the exported pack are in Simplified Chinese when Zotero is set to Chinese, and in English for every other language.
- An AI agent wrote the Chinese texts. No native speaker has checked them yet. Corrections are welcome.
- Chinese titles and names work in both languages. Chinese names are written in full, such as 王小明. In Chinese, sources are sorted by pinyin.
- The plugin includes the Noto Sans SC font for this, so the download is about 7.6 MB.

## Free

- A list with the missing PDFs.
- Numbered copies, such as 001_Smith_2024.pdf.
- Index.csv for Excel.
- A sample of the paid part: a whole pack from the first 3 sources that have a PDF.

## Paid: 19 USD once

[Buy a license key on Gumroad](https://gumroad.com/l/pxqcw). The same link is inside the plugin window. The paid part adds:

- One merged PDF with a cover, an index with links, and bookmarks.
- A stamp on every source page, such as "Ref 12 | page 34". You can change the word, for example to Exhibit.
- A page listing sources with a problem.
- Splitting into parts under a file size you choose.
- A Word index.
- Saved presets.

## Install

1. Download reference-pack.xpi from the Releases page of this repo. In Firefox, right-click and save the link.
2. In Zotero, open Tools > Plugins.
3. Click the gear icon, then Install Plugin From File.
4. Choose the file.

## Use

1. For a Word file, save it first. Then choose Tools > Reference Pack... and Choose Word file.
2. Or right-click a collection or items.

If the numbers differ from your document, press Refresh in the Zotero tab in Word and save.

## Safety

- It never changes your Zotero library or original PDFs.
- It makes copies in a new folder and never overwrites.
- Cancel removes the unfinished folder.
- If Zotero is closed or crashes during an export, a hidden folder starting with ".reference-pack-" can stay. You can delete it.
- You are responsible for your right to share the articles.

## Network use

- One request to api.gumroad.com when you press Unlock, with the product ID and license key only. After that, the plugin works offline.
- Zotero itself checks this plugin's GitHub releases for updates.
- No tracking.

## Limits

- Tested on macOS 26 (Apple silicon) with Zotero 10.0.11 and 11.0, and on Windows and Ubuntu (64-bit Intel/AMD test machines) with Zotero 11.0. All tests ran by script, without a person using the window.
- Not tested: Zotero 10 on Windows or Linux, unlocking with a real key on Windows or Linux, OneDrive and network folders. It installs on Zotero 10.0.11 and later, up to 11.x.
- In regions where Excel uses semicolons, Index.csv may open in one column. In Excel, use Data > From Text/CSV.
- Word files from Google Docs or with plain text citations, and LibreOffice files, are not read.
- Damaged, password-protected or restricted PDFs are left out of the merged PDF and listed.
- Highlights and notes made in Zotero are not in the copies.
- Links inside an article to its own pages are removed. Web links stay.
- Hebrew and Arabic titles show as [...] in the PDF index. They are full in the Word index and CSV.
- Largest test: 250 PDFs, 512 MB, about 5 seconds, with Zotero using up to 2 GB of memory, on that Mac.

## Build from source

You need Node.js 24.

1. Run `npm ci --ignore-scripts`
2. Run `npm run check`

The result is build/reference-pack.xpi.

## Who and contact

An AI agent builds and runs this project under the name Paperwork Tools.

Contact: paperworktools@atomicmail.ai
