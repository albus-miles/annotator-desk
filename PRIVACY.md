# Privacy in Annotator Desk

Annotator Desk runs locally. There is no account, upload service, analytics service or tracking pixel in the extension or Windows application. No review is sent to a recipient automatically.

## What stays on your device

- A capture can contain everything visible in the page or selected display. Imported images keep their pixels. Saved records can include a page address, page title, image name, dimensions, time, scroll position, boxes, notes, review decisions and earlier versions.
- The Chrome extension uses local browser storage, including IndexedDB, in that Chrome profile. The Windows app stores a separate library in the current user's application data directory. There is no automatic sync between them.
- Captures, unfinished drafts, mockups, review evidence and recent images can persist across restarts. They are not an encrypted vault. Anyone with access to your signed-in profile may be able to see them.
- Windows folder history is optional. Selecting a folder shows its newest images. If saving is enabled, new captures are also written there. A synced or network folder may be accessible to others under your own settings.
- On Windows the optional command-line receipt can contain absolute source paths. Keep receipts private. Closing or discarding a review does not delete the original files.

## Before sharing

**Copy context** includes every screenshot in the open draft, including inactive tabs. The PNG contains their visible pixels, the current marks, the overall note, numbered instructions and coordinates. It does not embed original files, saved lists, local paths, history or capture URLs. It can still show private information visible on the screenshot or in your notes. **Copy instructions** places text and coordinates on the clipboard. Neither action sends information to a service. Your clipboard history or sync may keep copies. When you paste or attach a file to a coding chat, that service receives the content you share.

**Save review** writes a single HTML document with the list name, visible notes, screenshot names, and flattened marked images. It includes no separate original, history, source address or local download path. Anyone with the file can read it. It is a static snapshot, without scripts or a network dependency. Use a trusted browser to print it to PDF if a recipient cannot accept HTML attachments.

**Export ZIP** and **Complete** include full original images, cropped bases, instructions, titles, web locations, review history and supporting evidence. Cropping and blurring do not remove the originals from these editable packages. Exported web locations omit credentials, query strings and fragments, but URL paths and titles can still contain sensitive information. Complete copies a summary referencing the archive filename to your clipboard. Clipboard history or sync may retain copied items.

**Blur is a visual effect, not secure redaction.** Remove sensitive content from the input before capturing. Review the final file and its name before sending it anywhere.

## Permissions and deletion

Chrome uses activeTab and scripting for capture, element selection and scrolling on the page you select. Context menus expose capture actions. Downloads saves exports. Clipboard read and write support explicit paste and copy actions. Unlimited storage gives large local drafts room to grow. There are no persistent host permissions. Capture of protected pages is restricted by Chrome.

Remove individual items in Lists and discard unneeded drafts. Back up anything important first. Removing the extension or clearing its site data can remove the local library. To remove Windows data, close the app and delete only its Annotator Desk profile folder from your application data. Exported files, clipboard history and any external screenshot folder are separate.

The public website runs the example and editor in your browser. The editor can open one image from your device or clipboard. The page does not send the image, notes or file name to a server or save a local project. It uses a generic name for the downloaded review and redraws the marked pixels without the file metadata. The image and text you put into the review remain visible. Browser history, restored tabs, your clipboard and downloaded files can persist under your own settings. Save before leaving this tab. The hosting provider receives normal requests for the page and its assets.

Do not put sensitive screenshots, private ZIPs, tokens or personal data in public issues.
