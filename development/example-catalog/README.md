# Model repository catalog

Add a public GitHub repository to [the registry](../../backend/sbml4humans/resources/example-repositories.json) with its URL and category. The category is `pbpk` or `tissue`. The repository name supplies the default ID and title. A row can override those fields and add a summary and website.

```json
{
  "repository": "https://github.com/owner/model-repository",
  "category": "pbpk"
}
```

The catalog lists the registry without requesting GitHub. Opening a repository checks its latest stable release for uploaded COMBINE archives. Set `modelPath` when the release keeps its OMEX or standalone SBML file in the repository. The lookup verifies that path at the release tag and prefers uploaded OMEX assets when available.

An optional release snapshot supplies known assets while GitHub is unavailable. The package list applies to the snapshot's release and assets. Use an empty list for verified SBML Core-only models and omit the list for unverified models.

[Package evidence](package-evidence.json) records the archive or model file SHA-256 hashes and the package declarations observed in their SBML documents. Refresh the evidence and package list when updating a verified release snapshot.
