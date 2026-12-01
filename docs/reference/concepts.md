# Report concepts

A report shows more than the model file contains: it resolves references, derives units, renders the math and names every element. These are the fields the report computes.

## Network

The objects of the model and their relationships in an interactive graph.

The network view draws the objects of the current model and their relationships. Selecting an object or a link opens the same inspector used by the tables. The graph is derived from the report without reading the SBML again. The model selector chooses the model or model definition to draw.

The reaction projection shows species, reactions, qualitative species and transitions. The kinetic projection adds parameters, kinetic laws and mathematical dependencies. The complete projection shows the document, every model, reported objects and archive boundary references. Layout and Render geometry is not yet available through the report contract.

The explorer uses straight edges with terminal markers for relationship roles. Cofactor splitting creates one visual copy per relationship, with every copy linked to the same SBML object. Nodes and Edges tables expose the projection's typed data, and visual mappings encode these values as colors, sizes and widths without changing the SBML model.

## Species-Reactions

Species and reactions with reactant, product and modifier relationships.

Species and qualitative species are circles. Reactions and qualitative transitions are squares. Reactant links run from a species to a reaction, product links from a reaction to a species, and modifier links from a species to the reaction it influences. An unresolved participant reference is reported instead of being matched by its name.

## Kinetic

The reaction graph with parameters, kinetic laws and mathematical dependencies.

The kinetic projection adds parameters, local parameters, kinetic laws, functions, rules, initial assignments and events. Mathematical dependencies use the references already resolved by the report, including the scope of local parameters. A dependency link runs from the referenced object to the formula which reads it.

## Complete graph

The document, all its models and reported objects, and their relationships.

The complete graph includes the SBML document, every model and model definition, external model definitions, nested objects and package objects represented by the report. It includes boundary objects referenced from other archive entries; selecting one opens the report and inspector of that entry. Source identities remain distinct across entries. Built-in unit names and unit factors have no report object and are not invented as SBML entities.

Reference links retain their direction. Faint dotted containment links show document and object ownership separately from biochemical relationships. The complete graph covers the whole current report entry; the model selector scopes only the reaction and kinetic projections.

## Biological force

A force layout guided by object size, compartments and biochemical relationship roles.

The biological layout separates overlapping glyphs, uses longer and weaker springs for modifiers and mathematical dependencies, and limits the pull of highly connected entities. Reactions whose participants share one compartment use that compartment as a layout hint. This changes drawing coordinates, not the model. Disconnected components are packed with padding. Layout runs outside the interface thread and does not replace source coordinates in an SBML document.

## Force directed

A general force layout with glyph collision handling and component packing.

The general force layout balances link springs and repulsion without biological relationship or compartment hints. It uses the same glyph collision handling and disconnected component packing as the biological layout.

## Identifiers

The identifier or report name of each graph object.

Graph labels use the same identifiers and names for anonymous objects as the report and its inspector. The object list remains searchable by these identifiers regardless of the label source.

## Names

The names stated in SBML, falling back to the identifiers of the report.

The graph uses the name an object states in SBML when it has one, and its report identifier otherwise. Labels are placed in the visible viewport without covering other glyphs or labels; selected and hovered objects have priority.

## Resolved metadata

Labels from the annotation services already used by the report.

Visible labels resolve identity annotations through the same annotation client, request queue and cache as the report inspector. The graph resolves at most 48 visible label targets at once, plus selected and hovered objects, and cancels queued requests when their targets leave the view. It does not fetch metadata for the whole graph. Missing or failed resolutions retain the SBML name or identifier. Generic SBO class terms do not replace biological names. Annotation lookups update text without restarting layout or uploading graph topology.

## primary key

The identifier the report gives to every element it shows.

SBML identifies an element by its id, which is unique within one model, and many elements of a model have no id at all. The report therefore builds a key of its own for every element, of the form `<scope>/<type>:<id>`: the scope, which is the model the element belongs to or the document for an element of the document, the type of the element and its id. An element without an id falls back to the element it sets, for an [initial assignment](initialassignment.md) or a rule, then to its meta id, and then to a key of what it is about: an element nested in another one is keyed after its parent and what it names, a reactant after its reaction and its species (`Reaction1.reactant.X`), a replacement after its element, its submodel and the element it reaches, a measure of an uncertainty after its type (`u_Km.standardDeviation`), a [list](listof.md) after its owner and its name in the file (`J0.listOfReactants`, and `listOfRules` for a list of the model), and an element which names nothing, an algebraic rule, a constraint, an event, a transition or an element the specification requires an id of and the file leaves without one, after its place among the elements of its type (`algebraicRule.0`, `reaction.2`). Where a list repeats such a key, a species which a reaction lists twice among its reactants, or where another element of the list carries that key as its own identifier, the repetition is told apart by its occurrence (`Reaction1.reactant.X.1`), so that no key the report derives for an element ever names another element of that list. The model of a document without an id is scoped as `model` and a model definition without one by its place, `modelDefinition.0`, which is the scope of every element of that definition and passes over the key of the model of the document; a digest of the XML scopes a model alone, the model of a document which no list holds and which a model definition keyed `model` takes that word from.

The primary key is what the links of a report point at and what the url of a report names when an element is selected. An element without an id is shown by the key alone, without the scope and the type in front of it, in the header of the inspector and as the label of every link to it. An element which the file nests in another one is named after that element and its place in it instead, because a meta id says nothing about where it sits: the kinetic law of `Reaction1` reads `Reaction1.kineticLaw`, the trigger of the event `Start` reads `Start.trigger`, an assignment of that event to `kp` reads `Start.kp`, a reactant `X` of `Reaction1` reads `Reaction1.X` and the list of the reactants of `Reaction1` reads `Reaction1.listOfReactants`.

## sbml type

The kind of element, which decides how the report shows it.

Every element of a report carries the name of its SBML class, for example `Species`, `AssignmentRule` or `Objective`. The report groups the elements of a model by it, and it decides the section of the report, the colour and the icon of the type mark, the columns of the table and the attributes the inspector shows.

The type is shown as the mark in front of every element, as the header of every section of the report and in the header of the inspector.

## derived units

The units of a quantity or of a formula as they follow from the model.

A model does not have to declare units everywhere: a compartment, a species or a parameter inherits the units of the model when it declares none, and the units of a formula follow from the units of the elements it uses. The report derives the units which follow from the model, reduces them to base units with their exponent, scale and multiplier, and renders the result as a formula. A quantity without a dimension reads `dimensionless`, and a dash says that the units are not declared or that the model does not say enough to derive them.

Derived units are shown in the column "derived units" of the tables, right of the size or the value they belong to, and in the inspector. They are the only units of a table, the units an element declares are a row of the inspector. They are the fastest check whether a kinetic law is dimensionally what it should be, because the derived units of a kinetic law are extent per time when the law is right.

A model whose formulas the derivation cannot walk to the end has no derived units at all. The units of a model are derived for the whole model at once, by walking every formula of it, and the report leaves that derivation undone where the walk would be longer than 5,000 steps or would not end at all. A sum of more than 5,000 terms is such a walk, and so is a much shorter formula which calls a function definition: the walk follows every call into the formula of the definition it names, once for each call, so a chain of definitions called within one another costs the length of the chain times the depth of the calls. A model whose function definitions call each other in a circle has no end to walk at all, which SBML forbids and a file can still say. Every element of such a model is reported without its derived units and shows the dash of a value which is not there, while the report of the model and everything else of its every element is the same as without it. The bound is the one the report keeps, chosen well below what the derivation has been seen to survive, and not a promise about every model below it.

## number

How the report shows a number which is infinite or not a number.

A double of SBML may be infinite or not a number, `INF`, `-INF` and `NaN` as a file writes them, and both are ordinary values: the upper bound of an unbounded flux is `INF`, and a `NaN` says that a quantity is defined but its number is not known. JSON has no literal for either of them, so the report sends them as the three constants `"Infinity"`, `"-Infinity"` and `"NaN"`, which keeps them apart from `null`, the attribute a file does not set at all.

The report shows an infinite value as the sign of infinity with the direction of its bound, ∞ and -∞, with the `INF` or `-INF` of the file as its tooltip, and a value which is not a number as `NaN`. An attribute which is not set stays the dash every empty cell of the report shows. Every other number is shown with six significant digits, and the full number is the tooltip of the rounded one.

## equation

The reaction written as a chemical equation.

The report writes every reaction as its reactants, an arrow and its products, with the stoichiometry in front of a species when it is not one, a minus in front of it when the stoichiometry is minus one, and the identifier of the species reference, or a question mark, when the stoichiometry is set by a rule instead of by a number. The arrow is a double arrow when the reaction is reversible and a single arrow when it is not.

The equation is a column of the table of reactions and a row of the inspector of a reaction, and it is what makes a list of reactions readable without opening any of them.

## qualifier

The relation between the element and the resource, from MIRIAM.

An annotation is a statement with three parts: the element, a qualifier and a resource. The qualifier says how the element relates to the resource, so that "is" and "is described by" are not mistaken for each other. The qualifiers are those of the [BioModels.net qualifiers](http://co.mbine.org/standards/qualifiers), which MIRIAM defines in two groups: the biology qualifiers (`BQB_`) relate the biological object an element stands for to the resource, the model qualifiers (`BQM_`) relate the modelling object an element stands for, for example the model itself or a kinetic law, to the resource.

Every card shows the qualifier of its term as its first badge, in front of the collection and the identifier, so that each resource says how it relates to the element. A term with several resources therefore shows the same qualifier on each of their cards.

| qualifier | meaning |
|---|---|
| `BQB_IS` | the biological entity has identity with the resource, for example a reaction and its exact counterpart in a database |
| `BQB_HAS_PART` | the biological entity includes the resource, physically or logically, for example a complex and one of its components |
| `BQB_IS_PART_OF` | the biological entity is a physical or logical part of the resource, for example a component and the complex it is part of |
| `BQB_IS_VERSION_OF` | the biological entity is a more specific version or an instance of the resource, for example a specific process and a generic process of the Gene Ontology |
| `BQB_HAS_VERSION` | the biological entity is a more general version of the resource, for example a generic protein and its species specific version in UniProt |
| `BQB_IS_HOMOLOG_TO` | the biological entity is homologous to the resource, the two share a common ancestor |
| `BQB_IS_DESCRIBED_BY` | the biological entity is described by the resource, for example a species or a parameter and the literature which describes it |
| `BQB_IS_ENCODED_BY` | the biological entity is encoded, directly or transitively, by the resource, for example a protein and its DNA sequence |
| `BQB_ENCODES` | the biological entity encodes, directly or transitively, the resource, for example a DNA sequence and a protein |
| `BQB_OCCURS_IN` | the biological entity is physically limited to a location which is the resource, for example the compartment a reaction takes place in |
| `BQB_HAS_PROPERTY` | the resource is a property of the biological entity, for example an enzymatic activity or a function it exerts |
| `BQB_IS_PROPERTY_OF` | the biological entity is a property of the resource |
| `BQB_HAS_TAXON` | the biological entity is taxonomically restricted to the resource, for example a reaction which only takes place in one species |
| `BQM_IS` | the modelling object is identical with the resource, for example a model and its entry in a database of models |
| `BQM_IS_DESCRIBED_BY` | the modelling object is described by the resource, for example a model or a kinetic law and the literature which describes it |
| `BQM_IS_DERIVED_FROM` | the modelling object is derived from the resource, for example a refinement or an adaptation of a previously described component |
| `BQM_IS_INSTANCE_OF` | the modelling object is an instance of the resource, for example a specific model and its generic form |
| `BQM_HAS_INSTANCE` | the modelling object has the resource as an instance, it is a class of the resource, for example a generic model and its specific forms |

## collection

The database of identifiers.org the resource belongs to.

A resource is named by a url of [identifiers.org](https://identifiers.org), which consists of a collection, the database or the ontology the entry is from, and the identifier of the entry in it. The collection is the part of the url which says where to look, for example `chebi`, `uniprot` or `go`.

The card shows the collection next to the identifier, so that an identifier such as `15377` is not read without knowing which database it belongs to.

## identifier

The identifier of the resource in its collection, linked to its primary provider.

The identifier is the part of the identifiers.org url which names the entry within its collection, for example `CHEBI:15377` in the collection `chebi`. It is unique within the collection, but not across collections.

The card shows the identifier as a link to the primary provider of the collection, the web site which identifiers.org recommends for it. The other web sites which show the entry are listed as the providers of the resource.

## ontology

The ontology of the Ontology Lookup Service which defines the term.

When a resource is a term of an ontology, the report asks the [Ontology Lookup Service](https://www.ebi.ac.uk/ols4) (OLS) of the EMBL-EBI for it. The label of the term, its IRI, its synonyms, its description and its cross references come from OLS, and the card shows them below the identifier. The ontology is the one of OLS which defines the term, for example the Gene Ontology or the Systems Biology Ontology.

The answers of OLS are cached by the report for 30 days, so a term is not asked for again with every report. A resource which is no term of an ontology of OLS shows no ontology.

## synonyms

Other names of the term in its ontology.

An ontology names a term once as its label and may know further names for it, which are the synonyms of the term. They come from the [Ontology Lookup Service](https://www.ebi.ac.uk/ols4) together with the rest of the term.

The card shows the first five synonyms below the label of the term and the rest behind "show all", because a term can have many, a compound of ChEBI often dozens.

## cross references

Entries of other databases which the ontology names for the term.

An ontology often states that a term corresponds to an entry of another database, for example a term of the Gene Ontology to an entry of Reactome or of the Enzyme Commission. These are the cross references of the term, and they come from the [Ontology Lookup Service](https://www.ebi.ac.uk/ols4) together with the rest of the term.

The card lists them below the description of the term and below the information of a ChEBI compound or a UniProt protein, with the database and the identifier of every entry, as a link where the ontology names one.

## providers

The web sites which show the entry of the resource.

A collection of [identifiers.org](https://identifiers.org) is shown by one or more web sites, its providers, and every provider has its own url for an entry. The report lists the providers which identifiers.org knows for the collection, so that an entry can be opened where it is best presented.

The card shows the providers in its last line, as links to the entry. The identifier itself links to the primary provider.

## formula

The molecular formula of the compound in ChEBI.

For a resource of the collection `chebi` the report asks [ChEBI](https://www.ebi.ac.uk/chebi/), the database of chemical entities of biological interest, for the compound. The formula is the molecular formula of the compound as ChEBI states it, for example `H2O`.

The card shows it in the information of the ChEBI compound, above the charge and the mass, next to the structure of the compound.

## charge

The net charge of the compound in ChEBI.

The charge is the net charge of the compound as [ChEBI](https://www.ebi.ac.uk/chebi/) states it, in units of the elementary charge. A charge of 0 means that the compound is neutral; a compound for which ChEBI states no charge shows no charge.

The card shows it in the information of the ChEBI compound, so that the charge of a species can be compared with the charge the model assumes for it.

## mass

The average mass of the compound in ChEBI, in Dalton.

The mass is the average mass of the compound as [ChEBI](https://www.ebi.ac.uk/chebi/) states it, in Dalton, which is numerically equal to the molar mass in grams per mole. It is the average over the natural distribution of the isotopes of the elements of the compound.

The card shows it in the information of the ChEBI compound.

## name

The recommended name of the protein in UniProt.

For a resource of the collection `uniprot` the report asks [UniProt](https://www.uniprot.org/), the database of protein sequences and their annotation, for the protein. The name is the recommended name of the protein as UniProt states it.

The card shows it, followed by the entry name of UniProt, in the first row of the information of the UniProt protein, above the organism and the genes.

## organism

The organism the protein is from.

The organism is the species the protein is from, as [UniProt](https://www.uniprot.org/) states it. The same protein can exist in many organisms with a different entry for each, so the organism tells which of them an annotation means.

The card shows it in the information of the UniProt protein.

## genes

The genes which encode the protein.

The genes are the names of the genes which encode the protein, as [UniProt](https://www.uniprot.org/) states them. A protein can be encoded by more than one gene, and a gene can have several names.

The card shows them in the information of the UniProt protein.

## length

The number of amino acids of the canonical sequence.

The length is the number of amino acids of the canonical sequence of the protein, the sequence which [UniProt](https://www.uniprot.org/) displays for the entry. Isoforms of the protein can be shorter or longer.

The card shows it in the information of the UniProt protein.

## function

What the protein does, as UniProt describes it.

The function is the text with which [UniProt](https://www.uniprot.org/) describes what the protein does, for example the reaction an enzyme catalyses or the process it takes part in. It is written by the curators of UniProt from the literature, and it can be long.

The card shows it in the information of the UniProt protein, below the other values.

## rendered math

The formula of an element as the report renders it.

SBML stores a formula as content MathML, which is precise and unreadable. The report turns it into the typeset formula a textbook would print, with fractions, powers, subscripts for the parts of a name and greek letters where a name is one, and keeps the same expression as an infix formula next to it, so that it can be read and copied as text.

The rendered formula is the column "math" of the tables of rules, function definitions, constraints and events, the kinetic law of a reaction, and the mathematics shown in the inspector. Where a formula names an element of the model, the report also links that element as a link of the kind "math".

Not every formula can be typeset. A formula too long to render is shown as text until it is rendered on demand, and the few formulas the report cannot typeset at all, a math whose content MathML libsbml refuses to write and a math nested more than 254 levels deep, are shown as the infix text alone. One such formula costs its own rendering and nothing else: the report of the document and of its every other element is the same as without it.

## rendered units

The units an element declares, rendered as a formula.

A units attribute names a unit definition, and a unit definition is a list of base units with an exponent, a scale and a multiplier. The report resolves the reference and renders the product as a formula, so that the inspector shows millimole over litre as a fraction next to the identifier `mmol_per_l` it comes from.

The rendered units appear in the units of the inspector and in the units column of the table of unit definitions, whose inspector shows them as the formula above the units the definition is built from.

## model kind

Whether a model is the model of the document or a model definition.

A document contains at most one model, but the comp package adds model definitions, which exist to be instantiated by a submodel and are not simulated themselves. The report reads both and marks every model as `model` or `modelDefinition`.

The kind is shown in the attributes of a model. The report opens the model of the document first and lets the model definitions be selected next to it.

## manifest

The entries of the COMBINE archive a report was built from.

A COMBINE archive holds the files of a modelling study with a manifest which names every entry, its format and whether it is a master file. The report is built for every SBML entry of the archive, and a plain SBML file which is submitted on its own is wrapped in an archive with one master entry, so that a report always comes with a manifest.

The manifest decides which report is shown first: the master entry when that entry has a report, and the first entry otherwise, because an archive does not have to mark one. It is also what the report offers when an archive holds more than one model.

## link into another document

A link which ends at an element of another entry of the archive.

The links of a report stay inside one SBML document, with one exception: a model of the comp package may instantiate a model of another document through an [external model definition](externalmodeldefinition.md), and its [replacements](replacedelement.md), [deletions](deletion.md) and [ports](port.md) then name elements of that document. Where the other document is part of the report, as another entry of the same COMBINE archive, the link ends at the element inside it.

Such a link shows the file name of the other entry next to the element, and following it opens the report of that entry. The element lists the link under "Referenced by" with the file name of the entry it comes from.

## validation

The errors and warnings libsbml finds in the document.

sbml4humans runs the consistency checks of [libsbml](https://sbml.org/software/libsbml/) on every document with the categories libsbml checks by default: the identifiers, the general rules of the specification and of its packages, the SBO terms, the math, the units, whether the model is overdetermined and the modelling practice. The errors libsbml finds while it reads the file are part of it too.

libsbml checks in stages and stops after the first stage which finds an error, so a document with an error of its identifiers shows none of its unit warnings until that error is fixed.

libsbml reports where in the file an issue is, not which element it concerns, so the report gives an issue to the element which starts closest before that position, and to the document when none does. For a document of the comp package libsbml instantiates the submodels to check them and says itself that its line numbers are unreliable: the element of such an issue can be the wrong one.

The external model definitions are checked against the documents which are part of the report; the validation reads no other file and fetches no url.

The validation runs apart from the report, in an isolated browser worker: the report appears first, and the errors and warnings appear when the validation is done, while a chip "validating" stands in the place of the counts. A validation which failed says so in that place, with the message of the failure, and a click on it opens the inspector of the document, which shows the failure with its details.

To check a model of the comp package libsbml instantiates every submodel of its main model, the submodels of those in turn, along the [model](model.md) definitions and the [external model definitions](externalmodeldefinition.md), so the work grows with the product of the submodels of every level. A document with submodels which expands to more than 10,000 elements, its own and those of every instance, is not validated, and only the errors libsbml finds while it reads the file are listed; a document without submodels is never skipped for its size.

A validation may take 60 seconds and its worker may reserve up to 1 GiB of memory. A worker which exceeds either limit is stopped. Completed entry results remain visible; unreached entries state why they were not checked. These limits keep the browser responsive and do not guarantee a complete validation. Model files are not sent to a service for validation.

## rule

The number of the validation rule of libsbml.

Every issue names the rule it breaks by its number in libsbml. A rule of SBML core has a number below 99000 and is one of the validation rules of the appendix of the specification, a number from 99000 to 99999 is a check of libsbml of its own, and a rule of a package carries the offset of the package, such as 1000000 and above for the comp package. Where the glossary cites a rule, its text is part of the explanation of the element in the help.

## severity

Whether an issue is an error, a warning or a note.

- `error`: the document breaks a rule the specification requires; a tool may refuse or misread it.
- `warning`: the document follows the rules, but something is likely not what was meant, such as a quantity without units.
- `info`: a note of libsbml, which usually needs no change.

## category

Which check of libsbml found the issue.

libsbml groups its checks in categories, such as the unit consistency, the identifier consistency or the consistency of a package. The list of all issues can be filtered by them.

## tables

The elements of the model in one table per type.

The report shows the elements of a model in one table per type, the compartments, the species, the reactions and every other type the model uses, in the order of the specification. The type bar above them filters the tables by type, the search filters their rows, and a click on a row opens the element in the inspector. The tables are one of the two views of a model, next to the [equations](#equations).

## equations

The differential, algebraic and delayed equations of the model.

A dynamical SBML model describes differential equations, possibly with algebraic constraints and mathematical delays, but it is not written as one system: the equations follow from the reactions, the rules, the events and the units of the model. The view "equations" shows this system as it would be printed in a paper, from the definitions to the system: the [function definitions](#function-definitions), the [assignment rules](#assignment-rules), the [reaction rates](#reaction-rates), the [ODE system](#ode-system) of the states, the [algebraic rules](#algebraic-rules), the [initial values and assignments](#initial-values-and-assignments) and the [events](#events).

Every symbol of an equation stands for an element of the model: a click on it opens the element in the inspector, and the inspector of a species, a reaction, a parameter or a compartment shows the equation of the element with a link to it in the view. The symbols are written from the identifiers, a subscript after an underscore and a greek letter where an identifier is one, `tau_mRNA` as τ with the subscript mRNA; the rate of a reaction is `v` with the identifier of the reaction as subscript.

The system is the one of the model of the document; a model with submodels is flattened first, and a symbol which the flattening makes up, the identifier of a submodel joined to the identifier of its element, links to no element. The equations are written by [sbmlsim-core](https://matthiaskoenig.github.io/sbmlsim-core/odes/), which also writes the system as Python/NumPy, Diffrax/JAX, Julia and R code and as LaTeX, typst and markdown documents: the tabs of the view show the [code](#code) of each format next to the math.

Flattening a model holds every element of every submodel instance at once, so a document with submodels of submodels asks for more memory than any report may use, however small the document itself is. A model which expands by its submodels to more than 10,000 elements, the elements of the document and those of every instance, is therefore not flattened and has no equations: the view says so with the size the model expands to, and the elements of the report are all there. It is the bound of the [validation](#validation), which instantiates the same submodels.

## ODE system

The rate of change of every state of the model.

A state is a quantity of the model which changes in time and is not given by an assignment rule: a species which takes part in reactions and is no boundary condition, or a species, a compartment, a parameter or a species reference with a rate rule. Its derivative in time is either written by its rate rule, or is the sum of the rates of the reactions it takes part in, each times its stoichiometry, negative as a reactant and positive as a product.

Every species is a state in the quantity the model declares, its amount if it has only substance units, else its concentration. A reaction changes the amount of a species, so the rate of change of a species in concentration is divided by the size of its compartment. If the size changes as well, the concentration changes with it while the amount stays: the derivative is the one of SBML Level 3 Version 2, section 3.4.6, `d[S]/dt = (1/V) dS/dt - ([S]/V) dV/dt`, the rates of the reactions divided by the size minus the dilution by the rate of the size. A boundary, constant or not reacting species in such a compartment keeps its amount and is diluted alone. A conversion factor of the species, else of the model, multiplies the rates of its reactions.

## reaction rates

The kinetic law of every reaction, the rate the ODE system is written with.

The rate of a reaction is its kinetic law, a rate of change of the extent of the reaction, in the units of extent per time. The [ODE system](#ode-system) is written with the rates, `v` with the identifier of the reaction as subscript, so that it stays as short as the network of the model. A local parameter of a kinetic law is written with the identifier of its reaction in front of its own, which keeps it apart from a parameter of the model of the same identifier. A reaction without a kinetic law has the rate zero.

## assignment rules

The quantities which are given by a formula at every time.

An assignment rule gives a quantity by a formula at every time, which is evaluated before the derivatives: the rate of a reaction or the derivative of a state may use it. The rules are listed in the order of their dependencies, a rule after the rules it uses. The size of a compartment with an assignment rule which changes in time has its rate of change as an assignment of its own, the derivative of the rule in time with the rates of the states it depends on, which dilutes the species in concentration in the compartment; the rate of a size with a rate rule is the rate rule itself.

## algebraic rules

The residual equations that constrain the model at every time.

An algebraic rule is shown as `0 = f(...)`, together with the differential equations it constrains. The rule does not name a variable to solve for. Structural matching identifies algebraic unknowns so the report does not invent dilution ODEs for those quantities. An algebraically determined compartment retains its symbolic size derivative in the concentration balances.

The Math view and Markdown, LaTeX and Typst reports retain algebraic rules and `delay(expression, duration)` calls. A delay evaluates the entire expression at the earlier time, including any changing duration specified by the model. Executable ODE exports have separate limitations.

## export limitations

This executable ODE format cannot represent every construct; Math remains available.

The standalone Python, Diffrax, Julia and R ODE templates cannot represent algebraic constraints or mathematical delays. Export is refused rather than silently changing the model. This is a limitation of these export templates, not the DAE and DDE solvers in sbmlsim-core. Math and Markdown, LaTeX and Typst reports retain the residuals, delay expressions and remaining equations. Antimony uses its complete-model converter and reports its own conversion failures.

## function definitions

The functions the math of the model calls.

A function definition names a formula of its arguments, which every other math of the model can call like a function of the math itself. Its arguments are its own symbols, they stand for no element of the model.

## initial values and assignments

Declared initial state values and formulas evaluated at time zero.

The initial conditions include declared numeric values of ODE state variables and InitialAssignments, including assignments to quantities that are not states. An InitialAssignment takes precedence over a declared value. Missing initial values are not interpreted as zero.

Amount and concentration conversions remain formulas. A concentration initialized by an amount is divided by the compartment's initial size; an amount initialized by a concentration is multiplied by it. Assignment rules can determine the initial size. The expressions shown here are evaluated in the model's initialization context, rather than at an arbitrary simulation time.

Compact value hints beside the ODEs refer to these initial conditions. A formula is an initial expression, not a numerically evaluated result. Events triggered at time zero may subsequently change the initialized values. The equations view does not run a simulation.

## events

The changes of the model at the moment a condition becomes true.

An event changes the values of the model at the moment its trigger becomes true, after its delay if it has one; events at the same moment are carried out by their priority. An event which changes the size of a compartment, directly or through a parameter of the assignment rule of the size, keeps the amounts of the species in it, so that their concentrations are converted from the size before the event to the size after it.

## unsupported constructs

The parts of the model which the ODE system does not hold.

Some constructs, such as fast-reaction equilibrium constraints or an assigned compartment size whose expression cannot be differentiated, are not fully represented. The remaining equations stay visible and the notice identifies the missing part. Algebraic rules and mathematical delays are rendered in Math; restrictions of executable code formats appear separately as export limitations.

## code

The equations as code or as a document, to copy or download.

The tabs of the view show the equations in the formats of [sbmlsim-core](https://matthiaskoenig.github.io/sbmlsim-core/odes/), to copy or to download: as Python/NumPy, Diffrax/JAX, Julia or R code, the ODE system as functions of the time, the states and the constants (the initial values, the rates of change and the assigned values), and as a LaTeX, typst or markdown document with the units, the tables and the equations of the model. A model with an unsupported construct is written as a document, but not as code.

The code holds the system alone. sbmlsim-core writes more: code which integrates the model with SciPy, Diffrax, OrdinaryDiffEq or deSolve and is verified against libroadrunner over the SBML test suite, documents with the names of the elements as symbols, and formats of templates of one's own. These custom exports are made with sbmlsim-core itself, see its [formats](https://matthiaskoenig.github.io/sbmlsim-core/odes/).

## defining equations

The formulas that define or update this element.

The table and Details show a state variable's ODE, a reaction's kinetic law, assignment and rate rules, initial assignments and event assignments that set the element. Rule and kinetic-law objects show the equation of their actual target or owner. Authored mathematical expressions remain visible when the ODE system cannot be generated or belongs to another model definition.

The last table column shows a compact first equation and the number of additional equations. Its Options control shares reaction-rate and assignment-rule expansion with the Equations panel. Selecting a row shows its equations in Details, where each expandable equation also offers a row override and a reset to the shared options. Symbols with verified source identities can be selected directly.

## Antimony report

The complete source model in human-readable Antimony notation.

The Antimony report converts the selected SBML entry with [libAntimony](https://github.com/sys-bio/antimony). It includes the model's reactions, rules, events, functions, units and annotations supported by Antimony. It describes the source model rather than replacing its reactions with the derived ODE system.

Companion models are limited to the documents admitted with the selected source. Conversion warnings appear as comments at the beginning of the report. Copy and Download preserve the generated Antimony text. The original SBML remains the authoritative source for constructs that Antimony cannot represent.

## network neighborhood

Focus the graph on declared participation or mathematical references around the selected object.

A neighborhood is a view of relationships already declared by the model. The selected species can be followed to reactions that produce, consume or modify it, and a mathematical object can be followed along the references of its expression. The direction and the selected number of steps determine which related objects are shown.

Focusing a neighborhood changes the displayed graph, not the SBML model, the source equations or the identity of its objects. Resetting the focus restores the wider projection. Search filtering can narrow the displayed neighborhood further.

## network hierarchy

Collapse declared compartments and model structure into reversible groups.

Groups use the compartment references and model ownership that the report has resolved from SBML. A collapsed group represents its source owner and the number of displayed members it contains. Connections between groups summarize existing source links and remain display aggregates rather than new biological reactions.

Comp model definitions and the submodel instances that reference them retain their distinct identities. A tissue prefix in an identifier is not evidence of containment or a substitute for a declared reference. Expanding a group restores its members; the source model and equations are unchanged.

## equation inspection

Inspect a linked symbol's source identity, declared quantities and defining equations.

A linked equation symbol identifies an object that the report has resolved. Its inspection card shows the source identifier, name, available units and declared initial conditions, together with links to its defining equations and the objects referenced by them. A dependency path follows these resolved references without merging objects that happen to have similar names.

An equation can override the expansion defaults for its own original source position. Expanding a reaction rate or assignment rule changes its presentation, while copying or downloading code continues to use the original export.

## search scopes

Combine model content search with explicit element type, compartment and model scopes.

The search recognizes `type:`, `compartment:` and `model:` terms at token boundaries. Scope values can be quoted when their names contain spaces. Multiple scope terms and ordinary search text are combined so that a result satisfies each requested restriction.

Authored identifiers are resolved exactly. Type labels and authored display names can be matched without letter case when no exact identifier takes precedence. Compartment and model membership come from resolved SBML references and ownership. URLs and unrecognized prefixes remain ordinary search text. Filter all views applies the matching content to tables, equations and the graph; ordinary search remains available without enabling that mode.

## model overview

Summarize the active model's declared controls and available mathematical coverage.

The overview describes the active model and archive entry. Its model kind, quantities controlled by differential equations, assignment rules and events, declared constants, and rule and event counts are derived from the report's actual objects. The generated equations belong to the entry's main model; another model definition is not assigned the main model's state count.

Missing reaction kinetics are reported only where kinetic interpretation is relevant. A constraint-based or qualitative model is not diagnosed as missing kinetic laws solely because it has none. Unsupported constructs and equation failures remain visible so that a partial mathematical representation is not mistaken for the whole model.

## unit diagnostic guidance

A missing unit declaration can prevent checking dimensional consistency, so review the units named in the diagnostic.

This guidance suggests how to investigate a unit diagnostic; it does not replace the validator's message or the specification rule. Inspect the affected object and its expression, including the units of referenced quantities. Missing declarations and an inconsistent combination of declared units are different findings, and a missing declaration alone does not establish that the numerical formula is wrong.

## SBO diagnostic guidance

Compare the declared SBO term with those allowed for this element to investigate its semantic annotation.

Read the canonical diagnostic and specification rule, then inspect the affected object's semantic annotation. This guidance does not supply a replacement SBO term or change the source model.

## equation diagnostic guidance

Review rules and reactions that determine the same variables to investigate the model's equation balance.

Follow the validator's diagnostic to the affected objects and compare the equations that control each variable. The application offers source and equation navigation where those objects have an exact representation. It does not repair the system or infer its numerical solvability from a graph view.

## expression diagnostic guidance

Review the indicated expression and its diagnostic to check how the mathematical expression is declared.

Inspect the original expression and the canonical specification rule named by the validator. A generated equation can help investigate the finding, but the original source remains the evidence for how the expression was declared.

## CellML import

Explore CellML models through SBML generated by sbml2cellml.

Standalone CellML 1.0, 1.1 and 2.0 models are converted by the pure Rust converter from [sbml2cellml 0.6.0](https://github.com/matthiaskoenig/sbml2cellml/releases/tag/0.6.0), then read by the same SBML report pipeline. Files and pasted content are converted locally in the browser. The source label and conversion warnings stay visible. Validation and exports operate on the generated SBML, not on the original CellML syntax. CellML RDF annotations and sidecar metadata remain in the original source and are not transferred by this converter.

The converter does not resolve imports. Flatten imported models with sbml2cellml first. Unsupported mathematics produces a clear conversion error; converter warnings identify any mathematics or quantities it could not preserve. No CellML imports are fetched over the network or read from local paths.

The Physiome section of Examples links original CellML files at immutable workspace commits from the SBML2CellML collection. Each card links its Physiome exposure for authorship, citation and license information. Entries that cannot be converted remain listed separately with their reason.

## definition equations

Definition equations before parent replacements, deletions and conversion factors.

Select a ModelDefinition to explore its authored equations, tables and network. The equations are generated with that definition as the root, including its own nested submodels and admitted external references. Reports and code exports use the same selected root. A definition is distinct from an instantiated submodel: parent replacements, deletions and conversion factors apply in the parent composition. Open the composition to inspect its effective equations. The selected source entry and canonical model key identify each scope, including archives where several entries reuse the same model identifiers.

Equation generation is lazy, cancellable and bounded by the same expansion budget as the main model. An unavailable definition equation does not substitute equations from the parent. A submodel's modelRef links to its definition; the Explore definition action opens that same source scope.
