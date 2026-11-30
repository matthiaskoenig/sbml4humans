# Privacy notice and terms of service for the Online SBML4Humans

We, the maintainers of [sbml4humans.de](https://sbml4humans.de), know you care how information about you is used. We appreciate that you trust us to use your information carefully and sensibly. This notice describes the Online SBML4Humans privacy policy.

By using the Online SBML4Humans facilities of [sbml4humans.de](https://sbml4humans.de), you agree to accept the practices, limitations and disclaimers described below.

## What is processed in your browser?

Opening a file or pasting SBML builds the report in your browser. Choosing **Validate on server** or an equation code export sends the source to the SBML4Humans server for that operation. The [local Python application](https://github.com/matthiaskoenig/sbml4humans) uses a server on your own machine for those requests.

Loading a model URL asks the server to download it. The server retains a temporary copy for validation and code exports, so those operations use the same source as the report. The app keeps its copy of URLs with query parameters, a fragment or credentials in tab memory. Only plain HTTP(S) URLs can be remembered by the URL input or included in its shareable report addresses.

## What information leaves your browser?

- Requests to the site and API expose connection and request information such as your IP address, the time and the requested path. The service uses operational logs and processing diagnostics to run and troubleshoot the application.
- Requests for annotation metadata can send individual identifiers to the service. It resolves them using resources such as Identifiers.org, the Ontology Lookup Service, ChEBI and UniProt. The report does not send the entire model for these lookups.
- Embedded raster images in model notes display without a network request. **Load external images** lets the browser contact the image hosts without sending the report address as a referrer. Those hosts receive the image requests and can see your IP address. Links in model notes open their destinations when you follow them.

## Does the service store your SBML model or file?

The service uses temporary files to perform requested server validation and code exports. URL reports retain a source snapshot for up to 15 minutes, subject to cache capacity. Models deliberately uploaded by another tool for sharing are kept for up to 24 hours under an opaque identifier. Local report construction in the browser does not create a server-side copy of the source.

## Analytics

Standard builds disable Google Analytics. A site operator can enable it when building the web application. In that case, the integration sends page paths without URL query parameters or fragments. Google Analytics can collect usage information, including connection information and cookies.

## How do we use information about you and your models?

The service uses submitted sources to provide requested reports, validation, and code exports. Connection and processing information helps maintain the service and diagnose problems.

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
