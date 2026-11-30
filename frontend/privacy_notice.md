# Privacy notice and terms of service for the Online SBML4Humans

We, the maintainers of [sbml4humans.de](https://sbml4humans.de), know you care how information about you is used. We appreciate that you trust us to use your information carefully and sensibly. This notice describes the Online SBML4Humans privacy policy.

By using the Online SBML4Humans facilities of [sbml4humans.de](https://sbml4humans.de), you agree to accept the practices, limitations and disclaimers described below.

## What is processed in your browser?

Reports, full SBML validation, CellML conversion and equation exports run in isolated browser workers. Opening or pasting a local model does not upload it. The Python helper writes a standalone HTML report and opens it without starting a service.

Loading a model URL downloads it directly from its source host, or from a checksum-verified public example mirror. That host sees the download request and connection information. The browser retains the downloaded bytes for validation and exports. Cross-origin restrictions may require downloading a file yourself and opening it locally.

The app keeps URLs with query parameters, fragments or credentials out of stored input history and shareable report addresses. Plain HTTP(S) model URLs can be remembered locally or included in hash-route links. Credentials in model URLs are rejected.

## What information leaves your browser?

- The static hosting provider receives ordinary requests for application files and public model examples, including connection information such as your IP address and the requested path. There is no application API, model upload store or shared processing cache.
- Annotation lookups send individual identifiers directly to public providers such as the Ontology Lookup Service, ChEBI and UniProt. They do not send the model. Namespace names and provider links use a bundled Identifiers.org registry snapshot.
- Embedded raster images in model notes display without a network request. **Load external images** lets the browser contact image hosts without sending the report address as a referrer. Those hosts see the image request and your IP address. Standalone reports restrict network connections to their named public metadata and example providers.
- BioModels search sends the submitted search term directly to BioModels. External links contact their destinations when followed.

## Does the application store your model?

Model bytes stay in tab memory until the report is closed or replaced. The app does not store private model contents in browser storage or on a server. Standalone HTML reports deliberately contain the original model, so treat a saved report like the source file when sharing it.

## Analytics

Standard builds disable Google Analytics. A site operator can enable it when building the web application. In that case, the integration sends page paths without URL query parameters or fragments. Google Analytics can collect usage information, including connection information and cookies.

## How do we use information about you and your models?

The browser uses model sources to provide reports, validation and exports. Public hosting and metadata providers process their requests under their own policies.

## Terms of service and disclaimers

[sbml4humans.de](https://sbml4humans.de) is a site devoted to providing information and resources concerning the Systems Biology Markup Language (SBML). It is a free online resource. While the developers and maintainers of [sbml4humans.de](https://sbml4humans.de) hope the content is useful, no one and no organization associated with the site make any claims, representations or other promises whatsoever about any aspect of the content.

### No contract

The information provided on [sbml4humans.de](https://sbml4humans.de) is being provided freely, and no agreement or contract is created between you and the Humboldt-University Berlin, the individual contributors of content on [sbml4humans.de](https://sbml4humans.de), any project administrators, or anyone else who is in any way connected with this project or services. You are being granted a limited license to copy what you find on this site; it does not create or imply any contractual or extracontractual liability on the part of [sbml4humans.de](https://sbml4humans.de) or any of its agents, members, organizers or other users.

### No warranty and no liability

All content on [sbml4humans.de](https://sbml4humans.de) is provided in the hope that it will be useful, but WITHOUT ANY WARRANTY, WITHOUT EVEN THE IMPLIED WARRANTY OF MERCHANTABILITY OR FITNESS FOR A PARTICULAR PURPOSE. Neither the Humboldt-University Berlin, nor collaborating institutions, nor the German Government, nor any of their employees, make any warranty, express or implied, including the warranties of merchantability and fitness for a particular purpose, or assumes any legal liability or responsibility for the accuracy, completeness, or usefulness of any information, results, apparatus, product, or process disclosed, or represents that its use would not infringe privately owned rights. The content is on an "as is" basis, and the Humboldt-University Berlin and any other organizations that have participated in the SBML4Humans project have no obligations to provide maintenance, support, updates, enhancements or modifications. In no event shall the Humboldt-University Berlin or any other organizations be liable to any party for direct, indirect, special, incidental or consequential damages, including lost profits, arising out of the use of this software and its documentation, even if the Humboldt-University Berlin or other organizations have been advised of the possibility of such damage.

No one associated with the SBML4Humans project, its hosting institutions, or anyone else, will be held liable for any breaches of privacy involving this service.

No one associated with the SBML4Humans project, its hosting institutions, or anyone else in any way whatsoever shall be held responsible for the appearance of any inaccurate, libelous, or objectionable content, or for your use of the information contained in or linked from these web pages.

### No endorsements

Reference herein to any specific commercial products, process, or service by trade name, trademark, manufacturer, or otherwise, does not necessarily constitute or imply its endorsement, recommendation, or favoring by the Humboldt-University Berlin, partner institutions, or the German Government. The views and opinions of authors expressed herein do not necessarily state or reflect those of the Humboldt-University Berlin, collaborating institutions, or the United States Government, and shall not be used for advertising or product endorsement purposes.

Adapted from the [SBML validator privacy notice](http://sbml.org/Facilities/Documentation/Privacy_notice_and_terms_of_service_for_the_Online_SBML_Validator).
