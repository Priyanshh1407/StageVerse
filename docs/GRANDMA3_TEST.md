# Testing the grandMA3 export (the one test it still needs)

**Where it stands.** The patch sheet's **grandMA3** button writes an XML file (`lib/patch/grandma3.js`). It is
well-formed (unit-tested, and parsed once with Python's XML parser), but it has never been loaded into grandMA3, and
two things from MA Lighting's manual (version 2.5, checked December 2026) mean it may not load as it is:

- The manual says the console exports its own patch as a **grandMA3 XML file** (saved in `gma3_library/patch`) or as
  **MVR**, but it does **not publish the XML schema** (no element or attribute names), so our layout
  (`<GMA3><Layer><Fixture FID= FixtureType= Patch=/>`) is our own guess at it.
- The only documented way to bring a **patch** in from a file is **MVR**, through **Partial Show Read**. No page
  describes importing a patch or layer from a grandMA3 XML file.

So the honest label today is "experimental". The test below settles it in about 15 minutes and does not need a
console: grandMA3 onPC is free from MA Lighting's download page (needs a free account).

## Test 1: learn the real layout (the most valuable one)

1. Install grandMA3 onPC, start it and make a new show.
2. Patch two or three fixtures from the library (any type), with fixture IDs such as 101, 102, 201, in universe 1.
3. **Patch** menu → **Export** → file type **grandMA3** (not MVR) → entire patch → name it → save.
4. Find the file (probably `C:\ProgramData\MALightingTechnology\gma3_library\patch\`, or the folder shown in the
   pop-up). Open it in a text editor.
5. Put it next to our export (in StageVerse: crew → patch sheet → **grandMA3**, using a show with similar lines) and
   compare: the root element, the element names, how the patch address and the fixture type are written.
6. Send me the real file's text (a few lines are enough). I'll make `toGrandMA3Xml` write that layout exactly and add a
   test that pins it.

## Test 2: try importing ours

The manual documents no import for a patch XML, so this may simply not be possible; either answer is useful.

1. In the same show, look for an import route for the file (Patch menu, the Import command, **Partial Show Read**).
   Put our file in the folder the real export used.
2. Note exactly what the console says: loaded, refused (and with what message), or nothing offered.
3. If it loads: screenshot the Patch window showing the imported lines. That screenshot is the proof the README can
   then use.

## If neither works: MVR

MVR is the documented route (Partial Show Read, then choose fixtures). It is a zip with `GeneralSceneDescription.xml`
and one GDTF file per fixture type, so an MVR export would need a GDTF file for each profile in the patch. That is a
bigger build and I would only start it after Test 1 shows what the console expects.

## Record the result

Update the status line in `README.md` (section 4 and the roadmap line), `FIX_LOG.md` and `UPGRADE_PLAN.md`
(search for "grandMA3"), and add the screenshot under `docs/media/`.
