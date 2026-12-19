# Changelog

All notable changes to Partio Inventory are recorded here. Dates are in YYYY-MM-DD form.

## Unreleased

### Added
- Assemblies screen: assemblies with their BOM revisions (draft, released, obsolete). Add, edit and delete lines; move designators to another part; resolve lines whose part wasn't found; copy a revision to change it; check stock for a build quantity.
- bom.csv, a fifth CSV file: import BOMs with the same preview as the other files (a line whose part isn't found is kept unresolved, as a warning), and BOMs are included in exports.
- Import BOM… on the Assemblies screen takes a simpler single-BOM file (line, pn and/or mpn, qty, designators, dnp, note) for the assembly on screen, imported as the revision chosen in the dialog. It has its own template.
- A not-fitted (DNP) line whose part isn't in the library isn't flagged: no import warning, and it doesn't count as unresolved.
- The demo blinky board has a released BOM.
- Builds: plan a build of an assembly from a draft or released BOM revision. The build keeps its own copy of the BOM (and says when the BOM has changed, with a refresh). Shortfalls count what earlier planned builds need first; a line can use a substitute part for one build. The pick list is sorted by location, with editable quantities. Completing a build takes the parts out of stock and puts the finished assemblies in, records what was used and the cost per unit in parts, and notes when it was built from a draft BOM. Building fewer than planned can plan the rest as a new build.
- Planned builds are listed on the Assemblies screen; an assembly's builds are shown on its BOM and on its part page. Stock history names each kind of entry in words.
- Purchasing screen: a shopping list grouped by vendor, then on order (by vendor and order number), then received. Add parts (from the screen, a part's page, or a build's shortages, less what's already coming) or anything else. Each part shows every vendor that sells it, priced for the quantity at its price breaks and rounded to the vendor's minimum and multiple, in the vendor's currency and your base currency; the list suggests a bigger quantity when it costs no more. Copy a vendor's list for a quick-add box, or save a cart CSV with their column names. Mark items ordered with an order number; receive all or part of an order into each part's usual location, with the price paid kept with the stock in the base currency.
- A part's page shows how many are on order or to buy, with Add to shopping list; a build's shortages show what's already coming.
- Labels for parts and locations, with a QR code the scanner reads (a part's PN, a location's code). Presets for Brother QL printers (62 mm tape at 62 × 13 mm for parts and 62 × 20 mm fold-over for locations, 62 × 29 mm die-cut, 29 mm tape) and sticker sheets (Avery L7160 and L7651 on A4, Avery 5160 on Letter), with a live preview, a choice of what's shown, copies, and a starting position on part-used sheets. Print from a part's page, ticked parts in the Parts list, a location (and optionally everything inside it), or straight after receiving an order.
- Printing goes straight to a chosen label or sheet printer on macOS and Linux (through CUPS), with the paper size matched to the driver's; on Windows, or with no printer chosen, the PDF opens in the system viewer. Labels can also be saved as PDFs.
- A build's pick list can be saved as a CSV file or opened as a PDF (to print or save from the PDF viewer).
- Vendor lookups with your own free API keys for DigiKey, Mouser and element14 (Settings → Vendor lookups; keys are kept in the system's secure storage, never in the library). **Look up…** in the part editor finds a part by vendor part number or MPN and fills in the vendor part, prices, minimum, multiple and packaging, plus the MPN, manufacturer and datasheet if blank. **Update prices** on a part's page, and on each vendor's group on the shopping list, refreshes price breaks, minimums and lifecycle, shows the vendor's stock, and reprices items still to buy.
- Vendors can be connected to DigiKey, Mouser, element14 or LCSC (Settings → Vendors), which decides their lookups and cart CSV columns. Vendor parts have an order multiple, editable in the part editor.
- Search matches inside words for anything three letters or longer ("548" finds BC548, "0710KL" finds RC0805FR-0710KL), in quick find, the Parts list and every part box. When nothing matches, close matches are offered instead (a character or two different: "BC548" finds BC547B), clearly marked. Scans, imports and BOM lines still match exactly.
- One part picker everywhere a part is chosen (shopping list, build substitutes, resolving and editing BOM lines, merging): type a PN, name, MPN, vendor part number or value and pick from the list. An exact PN, MPN or vendor part number comes first.
- The welcome screen's starter-data option no longer runs off the edge; long checkbox labels wrap.
- Builds keep only the installers, one download per kind (.dmg; .exe and .msi; .deb, .rpm and .AppImage), so the Linux downloads are no longer padded with build working files. CI uses the Node 24 versions of its GitHub actions, and Node 24.
- Single files (a pick list, the single-BOM template) are saved with the system's Save dialog, which starts in the folder last saved to. Exports and the set of templates still go into a new folder.
- Settings → Exchange rates: add, change and remove rates to your base currency.
- First-run screen: choose your currency (guessed from your system), add starter categories and vendors, then try the demo library, import your parts from CSV, or start empty.
- Demo library: 27 example parts (PNs from 90001) with locations, stock and suppliers. Settings can load it later or remove it; demo parts you've used since are kept.
- Changing the base currency clears exchange rates, which were relative to the old one.
- CSV import and export (format version 1, see docs/csv-format.md): locations, parts, stock and sources.
  Check shows exactly what an import will do, file by file and line by line, without changing anything;
  the import itself is all or nothing, with a backup first. Templates and a full library export are in Settings.
- Barcode scanning: scan a part label (PN, MPN or vendor part number) or a location label (L-code) with a USB or Bluetooth scanner to open it.
- Locations screen: a tree of storage locations with L-codes; add, rename, move inside another location, remove (archived if ever used) and restore; see what's held where, and move several parts at once.
- Stock on the part page: receive (with vendor, vendor part number, price and order number), move, count and remove, all recorded in the stock ledger. Receiving with a new vendor part number adds it to the part.
- Parts screen: category tree, searchable parts list (PN, name, description, MPN, SKU, value, package, category), inline name editing, and bulk archive, obsolete, recategorise and delete.
- Part editor: one form for a part with its manufacturer parts, vendor parts and price breaks; next 5-digit PN by default; suggested names for resistors, capacitors and semiconductors.
- Part page: details, stock, sources with a default vendor (★), where used, and history.
- Merging duplicates: stock moves across as ledger moves, sources and BOM lines follow, and the duplicate is archived; its PN still leads to the kept part.
- Quick find (⌘K / Ctrl+K): "10k 0603 1%" finds by value, package (including metric names) and tolerance.
- Settings: base currency, vendors, and packages with metric names and other aliases.
- Categories: add, rename, move and delete, with designator prefixes.
- Tests for parts, sources, search and merging, run against a real in-memory library.
- Project setup: Tauri 2 + React + TypeScript app shell with Parts, Locations, Assemblies, Purchasing and Settings screens.
- Library database in the system's app data folder, with schema migrations and a daily backup (newest 30 kept).
- Initial schema: parts, manufacturer and vendor parts, price breaks, categories, packages (with metric aliases), locations, stock ledger, BOMs, builds, shopping list, documents and search.
- API key storage in the system's secure storage (Keychain, Credential Manager, Secret Service).
- Schema tests, and CI that builds for macOS, Windows and Linux.
