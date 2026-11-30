# Loading a model

A report is created from a model you provide. The home page offers three ways to do that, and the examples page offers models which are already there. A fourth way does not use the web application at all: the python package opens the report of a file on your own machine, as [Reports from python](python.md) describes. Selected files and pasted SBML are parsed in a browser worker, including gzipped SBML and COMBINE archives. Choose **Validate on server** or an equation code format to send the original file or pasted text for that operation. URL, example and shared-upload reports are requested from the backend. A URL report retains a snapshot for validation and equation exports for up to 15 minutes, subject to cache capacity. Reload the URL report if its source snapshot expires.

## The three inputs

The home page has a tab for each input: "Upload", "URL" and "Paste".

Start with **Explore the Repressilator** to open a small gene regulation model immediately, then **Browse examples** for other models. Upload, URL and Paste accept your own SBML or COMBINE archives.

![The home page with the Repressilator shortcut, example browsing, and Upload, URL and Paste tabs](images/home-inputs.png)

**Upload** takes a file from your computer. Drop it onto the dashed area or use "Choose a file" and pick it in the file dialog, which offers the extensions `.xml`, `.sbml`, `.gz`, `.omex` and `.zip`. The report opens as soon as it is created.

**URL** takes the web address of a model, for example the download link of a model of BioModels or the raw url of a file in a git repository. Enter it and press "Load"; the backend downloads the address, follows up to 5 redirects and gives up after 60 seconds. Only `http` and `https` addresses of the public internet are downloaded: an address of the machine of the backend or of a private network (`localhost`, `10.x.x.x`, `192.168.x.x`, ...) is refused, also behind a redirect. This holds for the local server of `sbml4humans.show` as well, which opens a file of your machine by its path. The input remembers plain HTTP(S) addresses. Addresses with queries, fragments or credentials are omitted from its stored history and report links.

**Paste** takes the content of an SBML file as text. Paste the XML into the text area and press "Create report". This is the fastest way to look at a model which is in your clipboard or which you have just edited in a text editor.

## The accepted formats

The reader recognises three kinds of input by their content, rather than by the name of the file:

| input           | what it is                                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| SBML            | an SBML XML file                                                                                                                  |
| gzipped SBML    | the same file compressed with gzip, which is how large models are usually shipped                                                 |
| COMBINE archive | a zip file with a manifest, usually with the extension `.omex`, holding one or more SBML files next to the other files of a study |

An SBML file is read as a single [document](reference/sbmldocument.md) with one [model](reference/model.md) in it. A COMBINE archive is read entry by entry: the report holds one report per SBML entry of the archive, and the context bar of the report switches between them, as [Reading a report](report.md#archives-and-models) describes. A file which is not an archive is read the same way; [COMBINE archives](sbml.md#combine-archives) says why. An archive is also what lets the report follow a model of the comp package into the other files it is built from: an external model definition is resolved against the other entries of its archive and never fetched, as [Models of other documents](report.md#models-of-other-documents) describes.

## The examples

The examples page groups **PBPK**, **Tissue**, **BioModels**, **Physiome / CellML**, and **SBML examples**. Use the category navigation, search, format and package filters to narrow the collection. Cards lead with readable model names, retain their full identifiers, and show the declared packages. The OMEX badge describes an archive, while package badges describe its SBML documents. **Core only** and **Packages unknown** distinguish verified models without extensions from models whose packages have not been checked.

Published research models include links to their repository, project or publication, and release. **Open model** checks the latest stable release and opens its uploaded OMEX archive, or a registered model file at the release tag. Choose a file when a release provides several. The report keeps the resolved version URL, so its validation and exports refer to the same source. A cached release is marked and offers a file choice when GitHub cannot be checked. Bundled examples stay usable while the separate repository catalog loads or is unavailable.

![The examples page, with a filter above a grid of example cards](images/examples.png)

The bundled examples include:

- small models which each show one feature of SBML and are named after it, among them `algebraic_rule`, `notes`, `species`, `unit_definitions` and `distrib_uncertainties`
- small models written for the documentation, one per part of the data model which no published model of this list contains: `constraint_event`, a model of Level 3 Version 2 with a [constraint](reference/constraint.md) and its message, an [event](reference/event.md) whose trigger, priority and delay each carry an identifier, and a kinetic law with the list of [local parameters](reference/localparameter.md) of Level 3, which the curated models of Level 2 write in another list; `comp_deletion`, with the [deletions](reference/deletion.md), the [replacements](reference/replacedelement.md) and the chain of [references](reference/sbaseref.md) which reach into a submodel of a submodel; `fbc_bounds_v1` and `fbc_constraints_v3`, the [flux bound](reference/fluxbound.md) objects of fbc Version 1 and the [user defined constraints](reference/userdefinedconstraint.md) of Version 3; `qual_example`, a gene regulatory switch written with a logical and a Petri net [transition](reference/transition.md); `distrib_spans`, whose measurements are [intervals](reference/uncertspan.md) and distributions; and `list_of`, whose [lists](reference/listof.md) carry notes, an annotation, an SBO term, an id and a name of their own, one of them an empty list of rules with a note which says why
- published models, for example the repressilator, a model of hepatic glucose metabolism, and the physiologically based models of indocyanine green, dextromethorphan and sparteine, which use the comp package to build a body out of organ models
- published logical models which use the qual package, written by [TabularQual](https://github.com/sys-bio/TabularQual): `Faure2006`, the Boolean model of the mammalian cell cycle, in which every [input](reference/input.md) of a [transition](reference/transition.md) carries its sign, and `ThieffryThomas1995_multivalue`, the decision between lysis and lysogeny of the phage lambda, whose [qualitative species](reference/qualitativespecies.md) have up to four levels
- constraint based reconstructions which use the fbc package: the core model of _E. coli_ and Recon3D, the human reconstruction, which is large enough to show what a report does with tens of thousands of elements
- the first curated models of [BioModels](https://www.ebi.ac.uk/biomodels/), each read from its COMBINE archive
- four COMBINE archives, among them `CompModels`, which holds several SBML entries and is the example to look at when you want to see how an archive is shown

The kinds overlap: the repressilator is listed twice, once as the published model `BIOMD0000000012 (BIOMD0000000012_urn.xml)`, whose annotations are written as MIRIAM URNs, and once as the curated BioModels entry `BIOMD0000000012`, read from its archive.

The id of an example which is a model is the id of the model with the name of its file behind it, for example `icg_body (icg_body.xml)`; a model of BioModels keeps its accession, for example `BIOMD0000000012`; an archive is named by its file without the extension, for example `CompModels`. A bundled example opens at the address `/examples/<id>`, so a report of an example can be linked and bookmarked.

## Sharing a report

A report which was created from a url keeps that url in its own address, as `/report?url=<the url of the model>`. Anyone who opens that address gets the same report, because the backend downloads the model again. The state of the report, that is the selected element, the search and the filter of types, is part of the address as well; [The url of a report](report.md#the-url-of-a-report) lists the parameters.

A report which was created from an upload or from pasted content cannot be shared this way, because the model exists only in the browser tab it was loaded in. Reloading such a page shows "No report loaded" and the link back to the home page. A report which another tool opened has an address of its own, `/report?upload=<id>`, which can be shared for 24 hours, as the next section describes.

## Links from other tools

Other tools open a model in sbml4humans with an upload that has an address: they post the SBML file or COMBINE archive to `POST /api/upload`, in the multipart field `source`, which answers the id of the upload and the time it expires, and open `/report?upload=<id>`. [cy3sbml](https://matthiaskoenig.github.io/cy3sbml/), the SBML app of Cytoscape, does this for the model of a network. The backend keeps an upload for 24 hours and deletes it afterwards. Until then anyone with the address can open the report, so it can be shared like the report of a url; after that the address says that the upload is no longer available. An upload which cannot be read is refused and not kept, and an upload is at most 100 MB. While the server keeps too many uploads, a new one is refused with the message to try again later.

## When a model cannot be read

The application shows what went wrong instead of an empty report. Browser parse failures can show the parser’s details, including the position of invalid XML. The browser never retries them by uploading the source. Server requests use HTTP error statuses with concise messages, and validation results contain detailed libSBML findings when available.

- the browser parser reports when a file contains no SBML model
- a URL whose server cannot supply a model produces an upstream error. A download that takes more than 60 seconds times out
- a url which is no `http` or `https` address of the public internet is reported as not downloaded
- an upload, pasted content or a download larger than 100 MB is refused, and so is a gzipped model which decompresses to more than 100 MB or a COMBINE archive with more than 1000 entries, more than 100 MB uncompressed or an entry which is compressed more than 200 times
- a model whose report takes longer than 180 seconds or needs more than 4 GiB of memory is stopped, and the message says which of the two bounds it met; a report asked for while the server is busy with other reports says to try again in a moment, and a reader who asks for more reports than the server allows one address in a short time is answered that there were too many requests from it, which a moment later is over; the two bounds and the busy answer are those of a report of a request, an upload, a url or pasted content, while a report which `sbml4humans.show` opens from a path of your own machine is read as a file you trust, built by the server on your machine and bounded by neither
- a model which ends the process which reads it, which a model libsbml reads without a single error can do, is reported as "The document could not be reported: the process which read it ended unexpectedly"; every report of a file, a url, pasted content or an upload is built in a process of its own, so such a model costs that one report and nothing else
- a model which expands by its comp submodels to more than 10,000 elements is reported with all of its elements and without its equations: writing the equations flattens the model, which holds every element of every instance at once, so the equations share the bound of the validation, which instantiates the same submodels, and such a model is not validated either; the view of the equations says that they were not built and with which size the model passed the bound, and the server refuses a code export that exceeds this bound
- a backend which is not running is reported as not reachable, which is what a local development setup shows when only the frontend was started

The service returns a safe error message with an HTTP failure status. It does not echo source URLs, access tokens or tracebacks. Local application logs retain bounded operational diagnostics with private file permissions and redacted request targets.

Warnings of libsbml do not stop a report. A model which libsbml reads despite its errors is shown, with the elements it could read.

On **Examples**, select **BioModels** to search the live public repository. Search terms can match names, descriptions, publications and annotations. Preview a result before opening its SBML file or archive; curated and non-curated filters and paging help explore larger result sets.

## CellML models

Open standalone CellML 1.0, 1.1 or 2.0 files (`.cellml` or `.xml`), gzip files, URLs or pasted source. The released Rust converter from [sbml2cellml 0.6.0](https://github.com/matthiaskoenig/sbml2cellml/releases/tag/0.6.0) runs in the same parser on the browser and server. Files and pasted source stay local until validation or an export is requested. COMBINE archives can declare CellML entries. A source badge identifies the conversion, and converter warnings remain visible. Reports, validation and exports operate on generated SBML. CellML RDF annotations and sidecar metadata remain in the original source; the converter does not transfer them.

Models with imports must first be flattened with sbml2cellml. The app never follows CellML imports over the network or into the filesystem. Unsupported mathematics gives a conversion error.

The Physiome section links all 100 entries of SBML2CellML's pinned collection: 92 have verified Rust conversions, and eight remain in an expandable list with their conversion limitation. The CellML badge and format filter distinguish these sources from SBML. Open model reads the original at an immutable workspace commit. Source & citation links the Physiome exposure, preserving access to its authorship and individual license information. The app does not redistribute these model files.

[![The Physiome collection with CellML badges and original source links](images/examples-physiome.png)](images/examples-physiome.png)

[![Noble 1962 imported from CellML, showing its dependency network, quantities and equations](images/report-cellml.png)](images/report-cellml.png)

The model shown is [Noble 1962 from Physiome](https://models.physiomeproject.org/e/2a6); the source page provides its citation and license.
