# Profile stats and streak cards

## Goal

Restore a visible GitHub stats section and a reliable contribution streak on
Chitundu15's profile README without depending on third-party image endpoints.

## Design

A Node.js script will query GitHub GraphQL for the profile's contribution
calendar and public account/repository metrics, then write two local SVG files:
one stats card and one current-streak card. The README will embed those files.
The script will use Node's built-in `fetch`, validate the API response and
README markers, and fail without overwriting existing output when a request or
validation fails.

A GitHub Actions workflow will run daily and on manual dispatch. It will provide
the script a repository secret named `PROFILE_TOKEN` for account GraphQL reads,
and grant the workflow's built-in `GITHUB_TOKEN` only the `contents: write`
permission needed to commit changed SVGs. No personal token is stored in the
repository or requested in chat. The token must be configured by the repository
owner; the workflow should fail clearly if it is missing.

The streak counts consecutive active dates through today, or through yesterday
when today has no contribution. The stats card will show the contribution total
for the queried year, public repository count, public repository stars, and
followers. The generated images will be reproducible from the API data and
will not make claims about metrics that were not returned.

## Scope and compatibility

- Keep the existing profile content and social links.
- Replace the empty stats section and missing streak markers with local SVG
  references and explicit README markers.
- Remove the current external dependency installation and use supported
  Node.js 20 runtime features.
- Do not add a package manifest or expose the personal token.
- Keep manual workflow dispatch available for testing and updates.

## Failure handling

The script exits nonzero for missing credentials, GraphQL errors, incomplete
responses, or absent/duplicate README markers. It only writes generated output
after a successful API response and README validation. The workflow does not
commit when generated files are unchanged.

## Validation

Exercise streak calculation for activity today, yesterday, a gap, and no
activity. Validate generated SVG and README output without making a live
GitHub API request, and run the workflow script's focused tests.
