# mypolitics-asset-library

The shared library of assets of myPolitics and Sejmownik: party logos, photos of politicians, flags, symbols and
other pictures that many quizzes reuse. The files are served from `https://assets.mypolitics.pl/assets/library/`;
this repository holds only their manifest - what each file is, where it comes from and under which licence - and the
workflows that add files and publish the manifest. No image is ever committed here.

## How it works

1. Someone with write access runs the [`add-asset`](.github/workflows/add-asset.yaml) workflow with the address of a
   file and its data. The workflow downloads the file, checks it, normalises it, uploads it to the bucket and pushes a
   branch `asset/<id>` that adds the entry to the manifest.
2. A person, or Gieniek, opens the pull request of that branch. The [`integrate`](.github/workflows/integrate.yaml)
   workflow checks the manifest and downloads every added or changed file from `assets.mypolitics.pl` to compare it
   with its entry.
3. After the merge, [`publish-manifest`](.github/workflows/publish-manifest.yaml) publishes the manifest to
   `https://assets.mypolitics.pl/assets/library/manifest/`, where the apps read it.

A file is public as soon as step 1 uploads it, but the apps learn about it only from the published manifest.

## Adding an asset

1. Find the file and the page that states its licence (for Wikimedia Commons: the `File:` page and, on it, the link
   to the original file). Check that the licence is one of [the licences below](#licences).
2. Run the workflow: **Actions** > **add-asset** > **Run workflow**, on `main`, or from a terminal:

    ```shell
    gh workflow run add-asset.yaml -R gi-org-pl/mypolitics-asset-library \
      -f id=flag-eu -f kind=flag \
      -f file_url=https://upload.wikimedia.org/wikipedia/commons/b/b7/Flag_of_Europe.svg \
      -f source=https://commons.wikimedia.org/wiki/File:Flag_of_Europe.svg \
      -f licence=public-domain -f name='Flag of the European Union'
    ```

    | Input               | What it is                                                                                                                |
    | ------------------- | ------------------------------------------------------------------------------------------------------------------------- |
    | `id`                | The kind and lowercase words joined with `-`, such as `party-pis-logo` (see [Ids](#ids))                                  |
    | `kind`              | One of [the kinds](#kinds)                                                                                                |
    | `file_url`          | `https://` address of the file itself: SVG, PNG, JPEG or WebP, at most 10 MB                                              |
    | `source`            | `https://` page that shows where the file comes from and its licence; `file_url` if left empty                            |
    | `author`            | Who to credit; required by the CC BY licences                                                                             |
    | `licence`           | One of [the licences](#licences)                                                                                          |
    | `name`              | Name the apps show: in English, or a proper name as it is spelled (`Prawo i Sprawiedliwość`)                              |
    | `shape`             | `original`, `square` or `default`, the default of the kind (see [Files](#files))                                          |
    | `remove_background` | `true`, `false` or `default` (`true` for `person`), photos only (see [Backgrounds](#backgrounds))                         |
    | `background`        | Colour `#rrggbb` of the square behind a `square` logo; required for `party` (see [Logos on a colour](#logos-on-a-colour)) |
    | `crop`              | Part of the file to keep, `left,top,width,height` as fractions, such as `0,0,0.3,1` for the mark at the left of a logo    |
    | `padding`           | Margin of a logo on a colour, a fraction of the side from 0 to 0.4; by default the logo is sized to fit a circle          |
    | `recolour`          | Colours to change, `#rrggbb:#rrggbb` pairs separated by commas, or `*:#ffffff` for the whole logo                         |
    | `refs`              | Ids of the same thing in other systems, optional (see [References](#references))                                          |

3. Open the run. Its summary shows the uploaded file, the manifest entry and how to open the pull request: a link
   that opens it on GitHub, or the command for the GitHub CLI:

    ```shell
    gh pr create -R gi-org-pl/mypolitics-asset-library --base main --head asset/<id>       --title 'feat: Add <id> to the asset library' --body 'Added by <address of the run>'
    ```

    The workflow cannot open the pull request itself: GitHub Actions may not create pull requests in this
    organization, and a pull request created by a workflow would not start the checks.

4. Look at the pictures, which the `integrate` workflow puts into the description of the pull request, check the
   entry and merge the pull request after review. The manifest is published within
   a minute and the apps see it within five more (its cache).

On Discord it is enough to send the file or its link to Gieniek with the id, the source and the licence; Gieniek runs
the workflow and opens the pull request.

**A run fails** with a message that says what is wrong with the input or the file; fix it and run it again. Running
it again for the same id replaces the branch `asset/<id>` and so also updates an open pull request.

## Adding many assets

For more than a few assets, the [`add-assets`](.github/workflows/add-assets.yaml) workflow takes a list:

1. Push a branch with the list, such as `batch/parties` with `batches/parties.json`:

    ```json
    {
        "assets": [
            {
                "id": "party-razem",
                "kind": "party",
                "file_url": "https://upload.wikimedia.org/wikipedia/commons/b/ba/Razem.png",
                "source": "https://commons.wikimedia.org/wiki/File:Razem.png",
                "author": "Partia Razem",
                "licence": "official",
                "name": "Partia Razem",
                "shape": "square",
                "background": "#870f57",
                "refs": { "wikidata": "Q21006495" }
            }
        ]
    }
    ```

    The fields are the inputs of `add-asset`; `source`, `author`, `shape`, `remove_background`, `background`, `crop`,
    `padding`, `recolour` and `refs` are optional (`crop` may also be an array of four numbers, `padding` a number).

2. Run **add-assets** on `main` with the branch, the path of the list and a name for the batch:

    ```shell
    gh workflow run add-assets.yaml -R gi-org-pl/mypolitics-asset-library       -f list_branch=batch/parties -f list_path=batches/parties.json -f batch=parties
    ```

3. Every asset goes through the same checks as with `add-asset`. The run uploads the files that pass, pushes one
   branch per kind, `assets/<batch>-<kind>`, and its summary lists every asset with its result and the command that
   opens the pull request of each branch. An asset that fails does not stop the others; the run is marked as failed
   and the summary says why. Entries that are already in the library with the same file and data are skipped.

4. A branch that the workflow pushes again (a run for the same batch) updates its open pull request, but GitHub does
   not start the checks for a push made by a workflow. Close and reopen the pull request, from the page or with
   `gh pr close <number> && gh pr reopen <number>`, so that `integrate` checks it and fills its Preview section.

5. Delete the branch with the list once the pull requests are merged.

**Two pull requests change the same kind** and the second one has a conflict after the first is merged: run the
workflow for the second asset again. It starts from the current `main`. Before pushing, both workflows move their
commit onto the `main` of that moment, so a merge during a long run does not stop it; only when that merge changed
the same manifest file does the run fail, and it has to be run again.

## Changing and removing an asset

- **A new version of a file** (a party changed its logo): run the workflow with the same id. The new file gets a new
  key, the entry points to it, and the old file stays in the bucket, so quizzes that use it keep showing it.
- **Only the data** (a name, the author): run the workflow with the same id and the same file, or edit the entry in a
  pull request. The file stays the same.
- **Removing an asset**: remove its entry in a pull request. The file stays in the bucket - quizzes that used it still
  point to it. If the file itself has to go (for example after a takedown request), ask an admin: the workflow's role
  cannot delete anything.

## Publishing documents

The upload role may write only under `assets/library/`, so documents for the public (PDF, Office and OpenDocument
files, EPUB, ZIP, CSV and text) go to `assets/library/<folder>/` with the
[`add-documents`](.github/workflows/add-documents.yaml) workflow, such as `edu` for the education materials. They are
not assets: they have no manifest entry, and the library never lists or deletes them.

1. Attach the files to a release of this repository (`gh release create <tag> <files>`). The repository is public, so
   put nothing in the release that is not meant for the public. Every file of the release is published under its own
   name, which is lowercase letters and digits joined with `-`, with the extension of a published type.
2. Run the workflow on `main`:

    ```shell
    gh workflow run add-documents.yaml -R gi-org-pl/mypolitics-asset-library --ref main \
      -f release=edu-2026-12-30 -f folder=edu
    ```

    The folder is lowercase words joined with `-`, other than `manifest`, which the library itself uses (the images
    are files directly under `assets/library/`). A file that is already published is replaced only with
    `-f replace=true`.

The address is `https://assets.mypolitics.pl/assets/library/<folder>/<name>`. Before anything is uploaded the workflow
checks the SHA-256 of every file against the digest GitHub keeps for the release asset, the real type of the file
(not just its extension) against its extension, and a size of at most 50 MB. The types are the table `TYPES` at the top
of the workflow: the extension, the `Content-Type`, whether the browser shows the file (`inline`) or downloads it
(`attachment`) and the types that `file` may report for it; a new type is one more row. Nothing that a browser
executes (HTML, SVG, JavaScript) is in it. The last step opens every address and fails unless it answers 200 with the
right type and size; the run summary lists each address with its size and SHA-256. The files are cached for an hour,
because a file can be replaced.

## Standards

### Ids

An id is lowercase letters and digits in at least two words joined with `-`, at most 64 characters. The first word is
the kind: `party-pis-logo`, `person-donald-tusk`, `flag-pl`, `symbol-pistol`. Use the common short name of a party
or an organisation, and the first name and surname of a person; add a word when two would collide
(`person-jan-kowalski-1975`). An id never changes once it is merged, because apps may refer to it.

### Names

Every asset has one name, the one the apps show. It is in English, unless it is a proper name, which is written as it
is spelled in its own language: `Flag of the European Union`, but `Prawo i Sprawiedliwość` and `Donald Tusk`. The
manifest has no translated names.

### References

`refs` links an asset to the same thing in other systems, so that an app can find it by its own id: the 123rd MP of
the 10th term of the Sejm is `"refs": { "sejm": "10/123" }`, a party on Wikidata is `"refs": { "wikidata": "Q156874" }`.
The keys are lowercase system names and the values ids without spaces; a new system needs no change in this
repository. In the workflow input they are written as `sejm=10/123,wikidata=Q42`.

| System     | Id                                                           |
| ---------- | ------------------------------------------------------------ |
| `sejm`     | `<term>/<MP id>` of the [Sejm API](https://api.sejm.gov.pl/) |
| `wikidata` | The Wikidata item, such as `Q156874`                         |

### Kinds

| Kind           | What it is                                                                                  | Format | Default shape |
| -------------- | ------------------------------------------------------------------------------------------- | ------ | ------------- |
| `flag`         | Flag of a country, a region or an international organisation                                | logo   | `original`    |
| `organisation` | Logo of an institution, a trade union, a medium or another organisation that is not a party | logo   | `square`      |
| `other`        | Any other picture that more than one quiz or app reuses                                     | logo   | `original`    |
| `party`        | Logo of a political party or a coalition                                                    | logo   | `square`      |
| `person`       | Photo of a politician or another public person, without its background                      | photo  | `square`      |
| `symbol`       | Icon of an idea, a value or a topic, such as a pistol or a tree                             | logo   | `original`    |

Use `other` only when no kind fits. When several `other` assets have something in common, they deserve a kind of
their own.

A new kind is added in [`src/config/kinds.ts`](src/config/kinds.ts), in the `kind` options of
[`add-asset.yaml`](.github/workflows/add-asset.yaml), as an empty `manifest/<kind>.json` and in this table; the
checks fail if the first three differ.

### Files

Every file is normalised by its format and its shape. The shape is chosen per asset (`shape` in the workflow and in
a batch list); `default` takes the default of the kind from [the table above](#kinds).

| Format | Accepted input            | `original`                                                                                  | `square`                                                                                                                                                               |
| ------ | ------------------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| logo   | SVG, or PNG, JPEG or WebP | An SVG optimised with SVGO; a raster image as WebP fitted within 512x512 px, never enlarged | The whole logo centred on a transparent square with a margin of 6% on each side: an SVG gets a square view box, a raster image becomes a WebP square of at most 512 px |
| photo  | PNG, JPEG or WebP         | WebP, the whole photo fitted within 512x512 px, never enlarged                              | A portrait framed around the face (see [Portraits](#portraits)), as a WebP square of at most 512x512 px                                                                |

Logos are at most 200 KB and at least 64 px on their longer side; photos at most 100 KB and at least 100 px on their
shorter side. A `square` logo is never cut by the square itself; `crop` keeps only a part of the file, chosen by the
person who adds it. Prefer SVG for logos. Animated images, scripts, event handlers and links to other files inside an
SVG are refused.

### Logos on a colour

A `square` logo with a `background` becomes a tile: a full square of that colour with the logo centred on it, like
the square logo of Partia Razem. The empty space around the logo in its file is cut away first (transparent space, or
a plain background the file already has), so the logo is centred by what is drawn. The logo is then sized so that
every drawn pixel stays inside a circle of 80% of the side and its longer side takes at most 65% of it, because the
apps show these tiles in circles: a square signet takes about 57% of the side, a round one or a wide wordmark 65%.
`padding` (a fraction of the side, 0 to 0.4) overrides that for one asset. Every tile is then checked, when it is built
and again in the checks of its pull request: a tile with any part of the logo outside a circle of 84% of the side, or
with the logo more than 3% of the side off the centre, is refused, so a badly cropped logo cannot be merged. An SVG keeps its drawing inside the tile; a raster logo becomes an opaque WebP. The
manifest keeps the colour in `background`, and the check of a pull request renders the file and compares its corners
with it.

`recolour` changes colours of the logo, so a mark can be shown in the light version that parties use on their own
colour: `#263778:#ffffff` changes one colour of an SVG (`#000000` also covers parts with no colour set, which are
black), `*:#ffffff` paints the whole logo in one colour. A raster logo takes both forms too, once its background is
transparent; `knockout` makes a plain background transparent first: the area of the colour of the top left corner that touches
the edges of the image, so the same colour inside the logo stays.

**Party logos are always tiles of their mark** on a colour of the party:

- The mark is the signet (the heart of Koalicja Obywatelska, the crown of Nowa Nadzieja), or the short wordmark where
  that is the party's mark itself (`razem`, `LEWICA`, `PSL`), never the full name written out next to it. Take it from
  a file the party publishes on its own site or from Wikimedia Commons, as a separate file or as a `crop` of the full
  logo. Do not draw it; change its colours only to the light version on the party colour, as the party does on its
  own avatars.
- The background is never white: it is the main colour of the party, or a second colour of its logo where the mark
  would not stand out on the main one. The one exception is set per entry with `white_background: true` in the list (the
  manifest keeps it as `whiteBackground`); the check refuses a white party tile without it.
- Check the source: a site with the party's name in its address is not always the party's.
- A party with no usable mark is left out, and the pull request says why.
- Before the pull request, look at all the tiles in circles side by side; the marks should look about equally large.

### Portraits

A `square` photo is framed like an ID photo, the same way for every person:

1. The face and the eyes are found by the MediaPipe face detector (BlazeFace, Apache 2.0, in the ONNX build of
   [Qualcomm AI Hub](https://huggingface.co/qualcomm/MediaPipe-Face-Detection) v0.68.0, pinned by its SHA-256 and
   run with [ONNX Runtime](https://onnxruntime.ai/) (MIT) inside the workflow; downloaded once and cached). When there
   are several faces, the largest one is the person.
2. The background is removed (see [Backgrounds](#backgrounds)) on the whole photo, before any crop.
3. The square has the eyes at 40% of its height from the top and the face at 45% of its height, with the face centred
   horizontally. When the top of the head, as the background removal cuts it out, would not fit with a margin of 4%,
   the square grows until it does.
4. The body always reaches the bottom of the square. When the photo ends sooner, as the tight Sejm portraits do, the
   square is zoomed in instead: its bottom is the bottom of the body, its top keeps the 4% margin above the head, and
   the face may then take up to 65% of its height. Only the sides are filled with transparency, where the body is
   narrower than the square.
5. The result is 512 px, or the size of the square in the photo when that is smaller. A square smaller than 256 px is
   enlarged by at most 1.5 times, so a Sejm portrait of 110 px becomes about 150 px rather than a blurred 256 px.

A run fails, and the photo needs another source or a crop by hand, when no face is found, when the head touches the
top edge of the photo (it was cut in the source), when the face would not be centred within 5%, when the body would
end above the bottom of the square, or when the result would be smaller than 100 px.

### Backgrounds

The background of a photo of a person is removed by default, so the apps can put the person on any colour. The model
is [MODNet](https://github.com/ZHKKKe/MODNet) (Apache 2.0, the ONNX build
[`Xenova/modnet`](https://huggingface.co/Xenova/modnet) at a fixed revision), run with
[Transformers.js](https://github.com/huggingface/transformers.js) (Apache 2.0) inside the workflow; the model is
downloaded from Hugging Face once and cached. The result is a WebP with transparency. A run fails when less than 5% or
more than 95% of the photo is left, which means the model did not find a person; run it again with
`remove_background=false`, or for a bad cut that passes, do the same and replace the asset.

A photo without its background is a changed work. Remove the background only when the licence allows changes: CC0,
the public domain and CC BY allow it with the author credited, CC BY-SA too, and the result stays under the same
licence. Licences that forbid changes (ND) are not accepted at all.

Each file is stored as `assets/library/<id>.<hash>.<ext>`, where `<hash>` is the first 8 hexadecimal characters of
the SHA-256 of the stored file. A key is never overwritten: files are uploaded with `If-None-Match: *` and with
`Cache-Control: public, max-age=31536000, immutable`. The manifest is the only thing that is overwritten, with
`Cache-Control: public, max-age=300`. The layout of the whole bucket is described in
[mypolitics-assets-iac](https://github.com/gi-org-pl/mypolitics-assets-iac#layout-of-the-bucket).

### Licences

Every asset has a source and a licence, and the library takes only what it may publish. When in doubt, do not add
the file and ask.

| Licence           | When                                                                                                                                                             | Author   |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `CC0-1.0`         | The author waived all rights (CC0 1.0)                                                                                                                           | optional |
| `CC-BY-2.0`       | CC BY 2.0                                                                                                                                                        | required |
| `CC-BY-3.0`       | CC BY 3.0                                                                                                                                                        | required |
| `CC-BY-3.0-PL`    | CC BY 3.0 PL                                                                                                                                                     | required |
| `CC-BY-4.0`       | CC BY 4.0                                                                                                                                                        | required |
| `CC-BY-SA-2.0`    | CC BY-SA 2.0                                                                                                                                                     | required |
| `CC-BY-SA-2.5-PL` | CC BY-SA 2.5 PL                                                                                                                                                  | required |
| `CC-BY-SA-3.0`    | CC BY-SA 3.0                                                                                                                                                     | required |
| `CC-BY-SA-3.0-PL` | CC BY-SA 3.0 PL                                                                                                                                                  | required |
| `CC-BY-SA-4.0`    | CC BY-SA 4.0                                                                                                                                                     | required |
| `official`        | Official documents, materials, signs and symbols, such as flags and the logos of institutions and parties (art. 4 of the Polish Copyright Act); not for `person` | optional |
| `own-work`        | Made by Generacja Innowacja                                                                                                                                      | optional |
| `owner-provided`  | Provided by the foundation itself; the licence of the original is not verified                                                                                   | optional |
| `public-domain`   | The work is in the public domain, as its source states                                                                                                           | optional |
| `sejm`            | A photo of an MP from the Sejm API, which the Sejm lets everyone use free of charge with the author named; only for `person` (see below)                         | required |

- **The source** is the page that states the licence, not a search result or another site that copied the file.
- **Photos of people** need a free licence from their source (on Wikimedia Commons, usually CC BY or CC BY-SA, with
  the author as the page names them). A photo from a news site, a social network or a search engine is not free.
- **`owner-provided`** is for a file the foundation hands over itself (for example a photo of a candidate sent on
  Discord) when no source with a reusable licence exists. Its source is the file kept at a pinned commit of this
  repository, and its pull request names who provided it and when. Use it only on the foundation's explicit request.
- **Photos of MPs** come, in this order, from a photo the quizzes of myPolitics already use, when its source and
  licence are known; from Wikimedia Commons; from the Sejm API (`https://api.sejm.gov.pl/sejm/term10/MP/<id>/photo`,
  licence `sejm`, author `Kancelaria Sejmu`); or from another site only where it states a licence that allows this
  use. The Sejm lets everyone use the photos of its information system free of charge with the author named; its
  terms say nothing about changing them, which removing the background does, so these entries are marked in their
  pull request. The Sejm API photos are 110x137 px, so photos may be as small as 100 px on their shorter side.
- **Apps credit the author** of every asset whose licence requires it; `index.json` says which licences do.
- Other licences need a decision first; adding one means adding it to
  [`src/config/licences.ts`](src/config/licences.ts), to the `licence` options of the workflow and to this table.

## Manifest

The apps read `https://assets.mypolitics.pl/assets/library/manifest/index.json` and then the files of the kinds they
need:

```json
{
    "baseUrl": "https://assets.mypolitics.pl/",
    "commit": "<commit of this repository>",
    "kinds": {
        "flag": {
            "description": "...",
            "file": "assets/library/manifest/flag.json",
            "count": 1
        }
    },
    "licences": {
        "CC-BY-SA-4.0": {
            "name": "CC BY-SA 4.0",
            "url": "https://creativecommons.org/licenses/by-sa/4.0/",
            "attribution": true
        }
    }
}
```

Each kind has its own file in [`manifest/`](manifest), sorted by id, with the schema in
[`manifest.schema.json`](manifest.schema.json) (also published as `manifest/schema.json`):

```json
{
    "kind": "flag",
    "assets": [
        {
            "id": "flag-eu",
            "file": "assets/library/flag-eu.4e0fae68.svg",
            "mime": "image/svg+xml",
            "width": 900,
            "height": 600,
            "bytes": 661,
            "name": "Flag of the European Union",
            "source": "https://commons.wikimedia.org/wiki/File:Flag_of_Europe.svg",
            "licence": "public-domain",
            "refs": { "wikidata": "Q458" },
            "added": "2026-12-12"
        }
    ]
}
```

The address of a file is `baseUrl` + `file`. A quiz stores that full address, so it never needs the manifest to show
a picture, and a later version of the asset does not change an existing quiz.

## Checks

The `integrate` workflow runs on every pull request:

- `files`: no CRLF line endings, no file permission changes;
- `code`: formatting, types and unit tests of the scripts;
- `manifest`: the schema, sorted and unique ids, the kind in every id, the file key, the licence rules, the canonical
  JSON form (`npm run validate -- --fix` rewrites it), the workflow options against the configuration, and for every
  added or changed entry the published file: its type, `Cache-Control`, size, hash and dimensions.
- `preview`: puts a table of every added or changed asset, with its picture from `files.mypolitics.pl`, into the
  description of the pull request, between the `preview` markers of the
  [template](.github/pull_request_template.md), or in a new section at its end. It runs again on every push, so the
  table always shows the current state. When the table does not fit into a description (65,536 characters, about 200
  assets), the description shows only the pictures and links to the summary of the check, which has the whole table.

## Where the rest is

- The bucket `mypolitics-assets`, its CloudFront distribution and the bucket policy that lets this repository write
  under `assets/library/`: [mypolitics-assets-iac](https://github.com/gi-org-pl/mypolitics-assets-iac).
- The role `mypolitics-asset-library-github-upload`, which the workflows assume through OIDC from the `production`
  environment: [aws-iac](https://github.com/gi-org-pl/aws-iac).
- The settings of this repository and its `production` environment, which allows only `main`:
  [github-iac](https://github.com/gi-org-pl/github-iac).

## Development

```shell
npm ci
npm test
npm run typecheck
npm run format
npm run validate
```

To try the add-asset script without uploading anything, run it with the inputs as environment variables. It writes
the file to `out/` and the entry to the manifest; discard both afterwards.

```shell
INPUT_ID=flag-eu INPUT_KIND=flag INPUT_LICENCE=public-domain INPUT_NAME='Flag of the European Union' \
  INPUT_FILE_URL=https://upload.wikimedia.org/wikipedia/commons/b/b7/Flag_of_Europe.svg \
  node src/add-asset.ts
```
