# Data types

A data type is the kind of value an attribute or a field the report adds carries, for example a number, an identifier or a fragment of markup. The `type` column of every other page of the reference links here.

## `string` {#string}

A sequence of characters with no further restriction.

The XML Schema type `string` holds any finite sequence of characters, every character of Unicode except the two delimiters 0xFFFE and 0xFFFF, and the only further rules are those of XML itself: an ampersand is written `&amp;`, and an apostrophe or a quotation mark which would end the value is written `&apos;` or `&quot;`. Nothing else is asked of it and nothing references it: a string is read by a person, not by the model. The [name](sbase.md#name) of an element is the string every type carries.

The report shows a string as the text the file writes and a dash where the file writes nothing. Several of the fields the report adds are strings as well, the [equation](concepts.md#equation) of a reaction or the XML of an element, and the entry of the field says what they hold.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.1.

## `boolean` {#boolean}

A flag which is either true or false.

The XML Schema type `boolean` is the type of the flags of SBML: whether a species is [constant](species.md#constant), whether a reaction is [reversible](reaction.md#reversible), whether an event uses the values of the moment its trigger fired. An attribute writes `true` or `false`, and `1` and `0` are legal spellings of the same two values. In a MathML formula they are not: there `0` and `1` are numbers, and a Boolean value is the element `<true/>` or `<false/>`.

A flag the file leaves out is not the same as a flag set to false, and what an absent flag means is written in the entry of the attribute. The report keeps the two apart: a true flag is a check mark, a false flag a cross, and an attribute the file does not set the dash every empty value of the report shows.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.2.

## `integer` {#integer}

A whole number.

Decimal digits with an optional leading sign and nothing after them. The core specification calls this type `int` and holds it to the range of a signed 32 bit number, from -2147483648 to 2147483647; a package may narrow it where it uses a whole number, as the qual package does for the initial level of a [qualitative species](qualitativespecies.md) and for the result level of a [function term](functionterm.md), which its specification writes as a non-negative `int`. A whole number is exact and, unlike a [double](#double), carries neither a fractional part nor an exponent, which is what makes it the type of a count and of a level.

The report shows a whole number as the file writes it, and what the report counts itself, the number of elements of a [list](listof.md), is a whole number as well.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.3.

## `positiveInteger` {#positiveinteger}

A whole number greater than zero.

The XML Schema type `positiveInteger` holds 1, 2, 3 and so on, decimal digits with an optional leading plus, and neither zero nor a negative value. XML Schema sets no upper bound on it, but SBML uses the type only where the numbers are small: the [level](sbmldocument.md#level) and the [version](sbmldocument.md#version) of a file, which say which edition of the language the file is written in, are of this type.

The report shows both in the attributes of the document, which is where reading an unfamiliar file starts.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.4.

## `double` {#double}

A floating point number, which may be infinite or not a number.

SBML uses the XML Schema type `double` for quantities such as compartment sizes, initial species amounts and parameter values. It represents a number with IEEE 754 double precision. Decimal notation (`-0.3`) and scientific notation (`6.02E-23`) are both valid. Most decimal fractions are rounded to the nearest representable binary value.

The type also admits positive infinity (`INF`), negative infinity (`-INF`) and the special value `NaN`. For example, an upper flux bound of `INF` places no upper limit on the flux. These special values have their own [numeric displays](concepts.md#number). Each is an explicit value of the datatype. An absent attribute takes its meaning from the specification of that attribute.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.5.

## `ID` {#id}

An identifier which is unique in the whole file.

An XML `ID` identifies one element in the entire SBML document. Its value has the syntax of an XML name. It can contain characters such as hyphens, periods and many Unicode letters that are unavailable in an [SId](#sid). Every element that declares an `ID` must use a distinct value, including elements in separate model definitions within the same document.

Core SBML uses this type for [metaid](sbase.md#metaid). An RDF annotation with `rdf:about="#meta_glucose"` refers to the element whose `metaid` is `meta_glucose`. The element can independently have the model identifier `glucose` for use in equations. An XML fragment reference matches the document-wide `ID` exactly, including its case.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.6.

## `SId` {#sid}

The identifier of an element inside a model.

An `SId` is a case-sensitive identifier used by SBML elements and references. The first character must be an ASCII letter or underscore. Subsequent characters can also be digits. For example, `S1` and `s1` are distinct identifiers and `1S` is invalid.

Within a model, elements that share the ordinary identifier namespace must have different identifiers. A reaction and a species in that model cannot both declare `S1`. An [SIdRef](#sidref) uses an existing identifier to refer to its element. Several derived identifier types use the same spelling rules with their own scopes, including [UnitSId](#unitsid) for a model’s units, [LocalSId](#localsid) for reaction-local parameters and [PortSId](#portsid) for a model’s composition ports.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.7.

## `SIdRef` {#sidref}

A reference to an element of the same model by its identifier.

An attribute of type `SIdRef` holds the [SId](#sid) of an element of the model it is written in: the compartment of a species names a compartment, the variable of a rule names the element the rule computes, the conversion factor of a species names a parameter. Which kind of element a given attribute may name is no part of the type but of the attribute, and the entry of the attribute says it. A package may widen where the value is looked up: the references of the comp package which reach into a submodel name an identifier of that submodel and not of the model they are written in, the model reference of a submodel names a model of the document it is written in, and the model reference of an external model definition a model of the document at its source. The value is compared character by character like an identifier, and it has to exist where it is looked up: a reference which ends nowhere is a dangling reference, which makes the file invalid and leaves a simulation without a quantity it needs.

The report resolves every reference of a model against the elements of that model and shows a resolved one as a link to the element it names, while the element at the other end lists the reference under "Referenced by", so that a reference can be followed in both directions. A reference the report cannot resolve stays the text the file writes, without a link.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.8.

## `UnitSId` {#unitsid}

An identifier in the model’s unit namespace.

A `UnitSId` follows the spelling rules of an [SId](#sid) and identifies a unit. Each [unit definition](unitdefinition.md#id) must have a unique identifier among the units of its model and must respect the reserved names of SBML’s predefined units. A parameter in the same model can share the spelling of a unit identifier because the two are looked up separately.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.9.

## `UnitSIdRef` {#unitsidref}

A reference to a unit by its identifier.

The identifiers of units live in a space of their own: the id of a [unit definition](unitdefinition.md) is of the type [UnitSId](#unitsid), which has the syntax of an [SId](#sid) but is compared only against the other unit identifiers of the model and against the base unit names SBML reserves, `mole`, `litre`, `second`, `kilogram` and the other base units of Table 2 of the specification. An attribute of type `UnitSIdRef`, the units of a compartment, of a parameter or of a species, must name one of the two, a unit definition of the model or a base unit, and anything else is a dangling reference. Because the space is separate from the identifiers of the model, a parameter `volume` and a unit definition `volume` can exist side by side.

The report links a value which names a unit definition to that definition and renders the unit next to the identifier as a formula, the [rendered units](concepts.md#rendered-units); a base unit is no element of the model, so it stays text and only its rendering is added. The units an element ends up with, declared here or inherited from the model, are the [derived units](concepts.md#derived-units) the report computes on top of this.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.10.

## `LocalSId` {#localsid}

An identifier scoped to a reaction.

A `LocalSId` has the spelling rules of an [SId](#sid). A [local parameter](localparameter.md#id) must have a unique identifier among the local parameters of its reaction. Another reaction can declare the same identifier independently. Inside a kinetic law a local parameter takes precedence over a global parameter with the same identifier.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.11.

## `SBOTerm` {#sboterm}

The identifier of a term of the Systems Biology Ontology.

An `SBOTerm` is a stable accession in the Systems Biology Ontology. Its spelling is `SBO:` followed by seven decimal digits, including leading zeroes. For example, `SBO:0000014` identifies the participant role “enzyme”.

An [sboTerm](sbase.md#sboterm) attribute attaches one term to an SBML element. The ontology distinguishes participant roles, mathematical expressions, modeling frameworks and other categories. The element’s class determines which category is appropriate. A term gives tools and readers a common meaning for an element even when two models use different local names.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.1.12.

## `XHTML` {#xhtml}

A fragment of markup written for human readers.

The [notes](sbase.md#notes) of an element and the [message](constraint.md#message) of a constraint hold XHTML 1.0 in the namespace `http://www.w3.org/1999/xhtml`, which is declared either on the content itself, `<body xmlns="http://www.w3.org/1999/xhtml">`, or with a prefix on the `sbml` element of the file. The specification asks for no particular element, any well formed XHTML content is allowed, with the single restriction that it carries neither an XML declaration nor a DOCTYPE. This is where the documentation of a published model is written: paragraphs, headings, tables, links to the paper it comes from.

The report renders the markup which notes really use, among it paragraphs, lists, tables, images and links, and drops everything else, so that nothing a file brings with it can act on the page.

[SBML Level 3 Version 2 Core](https://sbml.org/documents/specifications/level-3/version-2/core/), Section 3.2.5.

## `Math` {#math}

A formula of the model in the renderings the report gives it.

SBML writes every formula as content MathML, which is exact and unreadable. The report converts each formula once and keeps the renderings of it: the latex which the page typesets the way a textbook prints a formula, and the same expression in the infix notation of Level 3, `k1 * S1 - k2 * S2`, which is one line of text and can be copied into another tool. The infix formula is always there, the latex only where the report could produce it.

Every formula the report shows is of this kind: the kinetic law of a reaction, the formula of a function definition, of an initial assignment, of a rule, of a constraint and of an event assignment, the trigger, the delay and the priority of an event, the condition of a function term of the qual package and the math of a parameter of an uncertainty of the distrib package. A table and the inspector show the typeset formula, the infix formula is its tooltip and what a click copies, and a formula too long to typeset stays text, which the inspector offers to render on demand where it shows the formula on a line of its own, while a table leaves it as it is. [Rendered math](concepts.md#rendered-math) describes this, and every element a formula names becomes a link of the kind [math](links.md#math).

A formula carries no latex when its mathematical structure exceeds the typesetting limits. The shared Rust renderer preserves its infix text, so it can still be read and the other elements retain their reports. Source admission has a separate mathematical depth limit; an input beyond that limit is refused with a diagnostic.

## `ModelHistory` {#modelhistory}

Who created an element and when it was changed.

The standard annotation of an element may carry its history, written in RDF: the terms of Dublin Core name the creators of the element, the date it was created and one date for every time it was changed, and inside a creator the name, the organisation and the electronic mail address are written with the terms of vCard. The report reads that block out of the annotation and keeps it as one value of the element, instead of leaving it in the XML for a reader to decipher.

Most files carry a history on the model alone, where it is the closest thing a model has to an author line. The report shows the creators with their organisation and their address, the date of creation and every date of modification, below the annotations in the inspector of the element.

## `latex` {#latex}

Units the report has rendered as a formula.

A field of this kind holds the latex of a unit which the page typesets with KaTeX: the units an element declares, resolved from the unit definition it names ([rendered units](concepts.md#rendered-units)), and the units the report derives for an element or for a formula ([derived units](concepts.md#derived-units)). Both are a product of base units with their exponent, so that millimole over litre is shown as that fraction and not as the identifier `mmol_per_l` a file happens to give it.

A dash stands where a model declares no units and where the report cannot derive any. A units attribute which names `dimensionless` shows its identifier alone, because a quantity without a dimension has no symbol which is shorter than the word.

## `list` {#list}

A field which holds as many values as the element has.

A field of this kind holds every value of an attribute which is not a single one, in the order the file writes them: the species of a model, the reactants of a reaction, the units of a unit definition, the annotations of any element. What the entries are is what the entry of the field says.

Where they are shown depends on the field: the elements of a list of the model are the rows of the table of their type, the elements a list of an element holds are a table in the inspector of that element, and a list without entries is the dash of an empty value. The `listOf` element of the file is not part of what such a field holds: where it states something of its own, a meta id, an SBO term, notes, an annotation, an id or a name, the report keeps it as a [ListOf](listof.md) element of its own, which the element owning the list points at.

## `anyURI` {#anyuri}

A character string which is read as a URI.

The XML Schema type `anyURI` holds a Uniform Resource Identifier as RFC 3986 defines it. That is an address of any of the three shapes such an identifier takes: a URL, `http://example.org/firefly.xml`, a URN, `urn:miriam:biomodels.db:BIOMD0000000002`, or a location relative to the document which writes it, `firefly.xml`. Only the syntax is asked of the value. Whether anything answers at that address, and whether what answers is what was meant, is nothing the file can settle.

The [source](externalmodeldefinition.md#source) of an external model definition is of this type, the document which holds the model. The distrib package asks the same of the [definitionURL](uncertparameter.md#definitionurl) of an uncertainty parameter and of an [uncert span](uncertspan.md#definitionurl), which names the term an external measure stands for, under the name `ExternalRef`: a string which has to be a valid URI. The report never fetches an address: a relative source is looked for among the entries of the COMBINE archive or among the files next to the document, and every other value is shown as the text the file writes.

[SBML Level 3 Package: Hierarchical Model Composition, Version 1 Release 3](https://sbml.org/documents/specifications/level-3/version-1/comp/), Section 3.2.2.

## `IDREF` {#idref}

A reference to an element of the document by its meta id.

`IDREF` is the companion the XML Schema 1.0 specification gives to the type [ID](#id): its value has the syntax of an `ID` and has to be the `ID` of an element defined elsewhere in a referenced document. Which document that is follows from the reference: it is the document the referenced model resides in, this file for a model definition of it and another file for an external model definition, and the value has to name an element inside that model. A meta id is unique in the whole file and not, like an identifier, in one model, so a value of this type names one element of a document without saying which instantiation of it is meant, which is what the comp package states per reference: the same element may be instantiated in many submodels.

The [metaIdRef](sbaseref.md#metaidref) of a port, a deletion or a replacement is the attribute of this type, and it is how an element which carries no identifier of its own is named, a rule or a reaction written without one. The report searches the element with that meta id in the model the reference reaches into and links it.

[SBML Level 3 Package: Hierarchical Model Composition, Version 1 Release 3](https://sbml.org/documents/specifications/level-3/version-1/comp/), Section 3.2.1.

## `PortSId` {#portsid}

An identifier in the model’s composition port namespace.

A `PortSId` follows the spelling rules of an [SId](#sid). Each [port](port.md#id) must have a unique identifier among the ports of its model. A port can therefore expose a species called `glucose` and itself be called `glucose`. A [PortSIdRef](#portsidref) selects the port.

[SBML Level 3 Package: Hierarchical Model Composition, Version 1 Release 3](https://sbml.org/documents/specifications/level-3/version-1/comp/), Section 3.2.3.

## `PortSIdRef` {#portsidref}

A reference to a port of a model by its identifier.

The identifier of a [port](port.md) is of the type [PortSId](#portsid), which the comp package derives from [SId](#sid): the syntax is that of an identifier, and the values live in a space of their own which spans the ports of one model. A port may therefore carry the identifier a species of the same model carries, without the two colliding and without one naming the other. An attribute of type `PortSIdRef` holds such a value, and it has to be the identifier of a port of the model the reference reaches into, not of the model which writes the reference.

A [deletion](deletion.md), a [replaced element](replacedelement.md), a [replaced by](replacedby.md) and every link of a nested [reference](sbaseref.md) name their element in exactly one of four ways, by port, by identifier, by unit identifier or by meta id, and a replaced element by a deletion as well; the port reference is the way which goes through the interface the other model offers instead of reaching past it. A [port](port.md) itself has only the other three, because no port may name a port of its own model; it reaches a port of one of its parts through a nested reference. The report resolves a port reference against the ports of the model the reference reaches into and links the port; where that model is not part of the report, it stays the text the file writes.

[SBML Level 3 Package: Hierarchical Model Composition, Version 1 Release 3](https://sbml.org/documents/specifications/level-3/version-1/comp/), Section 3.2.4.

## `CompSBase` {#compsbase}

What the comp package adds to an element, the replacements it takes part in.

The report keeps the two subcomponents the comp package adds to every element in one block: the [replaced elements](replacedelement.md), the elements of submodels which this element takes the place of, and the [replaced by](replacedby.md), the element of a submodel which takes the place of this one. An element may carry both, and an element which takes part in no replacement carries neither.

The inspector shows the block as two rows of the element: [comp:replacedBy](sbase.md#comp-replacedby), the submodel and the element inside it which takes the place of this one, and [comp:listOfReplacedElements](sbase.md#comp-listofreplacedelements), a table with one row per replacement, each naming its submodel and the element it replaces. Every one of these names is a link to the element it stands for.

## `FbcType` {#fbctype}

The sense of an objective, the direction in which it is optimised.

The [type](objective.md#type) of an [objective](objective.md) is the sense of the optimality constraint: whether an analysis looks for the flux distribution which makes the weighted sum of the fluxes as large as the bounds allow, or as small. Nothing else of the package carries the type, and the package has defined it with the same two values since Version 1.

The report shows the value as the file writes it, in the column "type" of the objectives of a model and in the inspector of an objective. The two values are:

- `maximize`
- `minimize`

[SBML Level 3 Package: Flux Balance Constraints, Version 3 Release 1](https://identifiers.org/combine.specifications/sbml.level-3.version-1.fbc.version-3.release-1), Section 3.2.1.

## `FbcVariableType` {#fbcvariabletype}

Whether a term of a sum is linear or quadratic in its variable.

Version 3 of the package added the type so that a [flux objective](fluxobjective.md) and a [component](userdefinedconstraintcomponent.md) of a user defined constraint say how their variable enters the sum. A linear term is the variable multiplied by its coefficient, `C * J`; a quadratic term is the square of the variable, `C * J^2`, or the product of the two variables where the term names a second one, `C * J1 * J2`. Without the attribute the two cannot be told apart, which is why Version 3 requires it; a document of Version 1 or Version 2 has no such attribute and every term of it is linear.

The report writes a term as the product it is, with a superscript two on a quadratic variable which stands alone and with the second variable next to the first where the term names one. The two values are:

- `linear`
- `quadratic`

[SBML Level 3 Package: Flux Balance Constraints, Version 3 Release 1](https://identifiers.org/combine.specifications/sbml.level-3.version-1.fbc.version-3.release-1), Section 3.2.2.

## `FbcOperation` {#fbcoperation}

How a flux bound of Version 1 relates the flux of a reaction to its value.

Version 1 of the package wrote a constraint of a flux as a [flux bound](fluxbound.md) of the model, one (in)equality of the form reaction, operator, value, and the operator is an attribute of this type: `R5 >= 0`, `R5 <= INF` and `R7 = 1.0` are three such bounds. Version 2 removed the construct and the type with it, because a [reaction](reaction.md) names the [parameters](parameter.md) of its lower and its upper bound instead, and which of the two a bound is follows from the attribute which names it.

The report shows the operation in the column "operation" of the flux bounds of a Version 1 model and next to the value in the inspector. The three values are the mathematical symbols `<=`, `>=` and `=`, in this order:

- `lessEqual`
- `greaterEqual`
- `equal`

[SBML Level 3 Package: Flux Balance Constraints, Version 1 Release 1](https://identifiers.org/combine.specifications/sbml.level-3.version-1.fbc.version-1.release-1), Section 3.2.2.

## `Association` {#association}

One node of the gene association of a reaction, of the three kinds the package defines.

`Association` is the abstract class of the nodes a [gene product association](geneproductassociation.md) is built from. It is never written as an element of its own: every node is one of its three subclasses, an [and](and.md), an [or](or.md) or a [gene product reference](geneproductref.md), and the name of the element is the name of that class with a small first letter. An `and` and an `or` hold two or more associations of their own, which is what makes the class recursive and the association of a reaction a tree of any depth.

The report gives every node an element of its own and renders the tree as the expression it stands for, with a link at every gene product it names. The association which the example of Section 3.9 encodes, an `or` of three complexes, reads `((g_b3670 and g_b3671) or (g_b0077 and g_b0078) or (g_b3768 and g_b3769 and g_b3767))` in the report: the expression is written with the identifiers the references hold, not with the labels the reconstruction knows the genes by.

[SBML Level 3 Package: Flux Balance Constraints, Version 3 Release 1](https://identifiers.org/combine.specifications/sbml.level-3.version-1.fbc.version-3.release-1), Section 3.10.

## `ModelFbc` {#modelfbc}

What the fbc package adds to a model, its strictness and its active objective.

The report keeps the two attributes which fbc gives a model as a whole in one block: whether the model keeps to the restrictions of a strict problem, and which of its [objectives](objective.md) is the one an analysis optimises. The second of them is an attribute of the list of objectives and not of the model, and the report carries a list as an object of its own only where it states something an `SBase` states, which is why the two are shown together.

The inspector shows the block as two rows of the model, [fbc:strict](model.md#fbc-strict) and [fbc:activeObjective](model.md#fbc-activeobjective), the second a link to the objective it names. The lists which fbc adds to a model are sections of the report and not part of this block.

## `SpeciesFbc` {#speciesfbc}

What the fbc package adds to a species, its composition and its charge.

The report keeps the two attributes which fbc gives a [species](species.md) in one block: the elemental composition of the species and its charge. Neither enters the mathematics of the model, and together they are what a check of the mass and the charge balance of a reaction needs.

The inspector shows the block as two rows of the species, [fbc:chemicalFormula](species.md#fbc-chemicalformula) and [fbc:charge](species.md#fbc-charge).

## `ReactionFbc` {#reactionfbc}

What the fbc package adds to a reaction, its flux bounds and its genes.

The report keeps the three things which fbc gives a [reaction](reaction.md) in one block: the [parameters](parameter.md) which bound its flux from below and from above, and the [gene product association](geneproductassociation.md) which says under which genes it can run.

The inspector shows the block as three rows of the reaction, [fbc:lowerFluxBound](reaction.md#fbc-lowerfluxbound) and [fbc:upperFluxBound](reaction.md#fbc-upperfluxbound), each a link to the parameter it names, and [fbc:geneProductAssociation](reaction.md#fbc-geneproductassociation), which names the association and renders its tree below it. The two bounds are columns of the table of the reactions as well.

## `sign` {#sign}

The direction of the influence an input carries within the system.

The [sign](input.md#sign) of an [input](input.md) says whether the contribution of the species it names is positive, negative, both or not known. It is the arrow and the bar of a regulatory network: an activation, an inhibition, an influence which is one or the other depending on the levels of the other regulators, and one the file does not decide. The package defines the type for visualisation: the mathematics of a [transition](transition.md) is in its [function terms](functionterm.md), and the sign has no impact on it.

The report shows the sign next to the species of the input, in the column of the inputs of a transition and in the table of the inputs in the inspector. The four values are:

- `positive`
- `negative`
- `dual`
- `unknown`

[SBML Level 3 Package: Qualitative Models, Version 1 Release 1](https://sbml.org/documents/specifications/level-3/version-1/qual/), Section 3.2.1.

## `transitionInputEffect` {#transitioninputeffect}

What a transition does to the level of a species it reads.

The [transition effect](input.md#transitioneffect) of an [input](input.md) tells a read from a consumption. With `none` the level of the species is not modified by the [transition](transition.md), which is what a logical model writes and what a read arc of a Petri net is. With `consumption` the level is decreased by the [result level](functionterm.md#resultlevel) of the term which applies, multiplied by the [threshold level](input.md#thresholdlevel) of the input where it sets one, which is how a Petri net takes the tokens of the place before a transition away.

A species which is [constant](qualitativespecies.md#constant) may only be read, so an input of such a species cannot be consumed. The report shows the effect in the table of the inputs in the inspector of the transition. The two values are:

- `none`
- `consumption`

[SBML Level 3 Package: Qualitative Models, Version 1 Release 1](https://sbml.org/documents/specifications/level-3/version-1/qual/), Section 3.2.2.

## `transitionOutputEffect` {#transitionoutputeffect}

Whether a transition adds to the level of a species it changes or sets it.

The [transition effect](output.md#transitioneffect) of an [output](output.md) is the attribute which says in which of the two formalisms of the package a file is written. With `production` the level of the species is increased by the [result level](functionterm.md#resultlevel) of the term which applies, multiplied by the [output level](output.md#outputlevel) of the output, which is the weight of the arc of a Petri net; an output of this effect has to state its output level, because SBML Level 3 has no default values. With `assignmentLevel` the level of the species becomes that result level, which is how a logical model assigns the value of its rule, and the output level has no meaning.

The report shows the effect in the table of the outputs in the inspector of the transition. The two values are:

- `production`
- `assignmentLevel`

[SBML Level 3 Package: Qualitative Models, Version 1 Release 1](https://sbml.org/documents/specifications/level-3/version-1/qual/), Section 3.2.3.

## `UncertKind` {#uncertkind}

Which statistical measure an uncert parameter of an uncertainty is.

`UncertKind` is derived from [string](#string) and holds one of sixteen values, the [type](uncertparameter.md#type) of an [uncert parameter](uncertparameter.md). Ten of them are a single number, which the parameter writes in its [value](uncertparameter.md#value) or reads from the element its [var](uncertparameter.md#var) names: the mean, the median, the mode, the variance, the standard deviation, the standard error, the coefficient of variation, the skewness, the kurtosis and the size of the sample. Four of them are an interval and are written as an [uncert span](uncertspan.md), with the two ends of the interval in the place of that single number: the range, the confidence interval, the credible interval and the interquartile range. The last two say where a number comes from rather than what it is: `distribution`, the distribution the value was drawn from, and `externalParameter`, a measure this specification does not define, the only value which may be written as either class and the only one which has to carry a [definition](uncertparameter.md#definitionurl).

Which attributes and which children a measure may carry follows from its value, and the table of Section 3.11.1 of the specification states it per value: a single number carries units and a value or a var, an interval carries units and its two ends, a distribution carries a definition, math and parameters of its own, and an external parameter may carry all of them. The report shows the value in the first column of the measures of an [uncertainty](uncertainty.md) and as the name of a measure which carries no identifier of its own. The sixteen values are:

The historical `coeffientOfVariation` spelling also denotes the coefficient of variation. The report preserves that spelling when it appears in the source.

- `coefficientOfVariation`
- `kurtosis`
- `mean`
- `median`
- `mode`
- `sampleSize`
- `skewness`
- `standardDeviation`
- `standardError`
- `variance`
- `confidenceInterval`
- `credibleInterval`
- `interquartileRange`
- `range`
- `externalParameter`
- `distribution`

[The Distributions Package for SBML Level 3, Version 1 Release 1](https://sbml.org/specifications/sbml-level-3/version-1/distrib/version-1/release-1/sbml-level-3-version-1-distrib-version-1-release-1.pdf), Section 3.3.2.
