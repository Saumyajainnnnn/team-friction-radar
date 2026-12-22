const { timingSafeEqual } = require('node:crypto');
const api = require('@forge/api');
const { route, routeFromAbsolute } = api;

const MAX_BACKFILL_BATCH_SIZE = 5;
const BITBUCKET_SLUG_PATTERN = /^[a-z0-9._-]+$/i;
const BITBUCKET_UUID_PATTERN = /^\{[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}$/i;
const BITBUCKET_PROFILE_UUID_PATTERN = /^\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?$/i;

function getHeader(request, name) {
    const value = request.headers?.[name.toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
}

function isAuthorized(request) {
    const secret = process.env.BITBUCKET_WEBHOOK_SECRET;
    const authorization = getHeader(request, 'authorization');

    if (!secret || typeof authorization !== 'string' || !authorization.startsWith('Bearer ')) {
        return false;
    }

    const provided = Buffer.from(authorization.slice('Bearer '.length));
    const expected = Buffer.from(secret);

    return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function isValidIdentity(record) {
    const workspace = String(record?.workspace || '');
    const repoSlug = String(record?.repoSlug || '');
    return Boolean(
        (BITBUCKET_SLUG_PATTERN.test(workspace) || BITBUCKET_UUID_PATTERN.test(workspace)) &&
        (BITBUCKET_SLUG_PATTERN.test(repoSlug) || BITBUCKET_UUID_PATTERN.test(repoSlug)) &&
        /^\d+$/.test(String(record?.pullRequestId || ''))
    );
}

function parseRequestBody(request) {
    try {
        return JSON.parse(request.body || '{}');
    } catch (error) {
        if (error instanceof SyntaxError) return null;
        throw error;
    }
}

function getCanonicalPullRequestUrl(pullRequest, record) {
    const href = pullRequest?.links?.html?.href;
    if (typeof href !== 'string') {
        throw new Error('Bitbucket did not return a pull-request HTML URL.');
    }

    let url;
    try {
        url = new URL(href);
    } catch (error) {
        if (error instanceof TypeError) {
            throw new Error('Bitbucket returned an invalid pull-request HTML URL.');
        }
        throw error;
    }

    const pathParts = url.pathname.split('/').filter(Boolean);
    let workspace;
    let repoSlug;
    try {
        workspace = decodeURIComponent(pathParts[0] || '');
        repoSlug = decodeURIComponent(pathParts[1] || '');
    } catch (error) {
        if (error instanceof URIError) {
            throw new Error('Bitbucket returned a pull-request URL with invalid path encoding.');
        }
        throw error;
    }

    if (
        url.protocol !== 'https:' ||
        url.hostname.toLowerCase() !== 'bitbucket.org' ||
        pathParts.length < 4 ||
        pathParts[2] !== 'pull-requests' ||
        pathParts[3] !== String(record.pullRequestId) ||
        !BITBUCKET_SLUG_PATTERN.test(workspace) ||
        !BITBUCKET_SLUG_PATTERN.test(repoSlug) ||
        BITBUCKET_UUID_PATTERN.test(workspace) ||
        BITBUCKET_UUID_PATTERN.test(repoSlug)
    ) {
        throw new Error('Bitbucket returned a non-canonical pull-request URL.');
    }

    return url.href;
}

function resolveCanonicalBitbucketProfile(user) {
    const href = user?.links?.html?.href;
    if (typeof href !== 'string') {
        return { url: null, status: 'missing-html-link' };
    }

    let url;
    try {
        url = new URL(href);
    } catch (error) {
        if (error instanceof TypeError) {
            return { url: null, status: 'invalid-url' };
        }
        throw error;
    }

    const pathParts = url.pathname.split('/').filter(Boolean);
    let accountPath;
    try {
        accountPath = decodeURIComponent(pathParts[0] || '');
    } catch (error) {
        if (error instanceof URIError) {
            return { url: null, status: 'invalid-path-encoding' };
        }
        throw error;
    }

    if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'bitbucket.org') {
        return { url: null, status: 'untrusted-host' };
    }
    if (
        pathParts.length !== 1 ||
        !(
            BITBUCKET_SLUG_PATTERN.test(accountPath) ||
            BITBUCKET_PROFILE_UUID_PATTERN.test(accountPath)
        )
    ) {
        return { url: null, status: 'unsupported-profile-path' };
    }

    return { url: url.href, status: 'usable' };
}

function getCanonicalBitbucketProfileUrl(user) {
    return resolveCanonicalBitbucketProfile(user).url;
}

async function fetchPullRequestMetadata(record) {
    const identity = {
        workspace: record.workspace,
        repoSlug: record.repoSlug,
        pullRequestId: record.pullRequestId
    };
    const requestPath = route`/2.0/repositories/${record.workspace}/${record.repoSlug}/pullrequests/${record.pullRequestId}`;
    console.info('Looking up canonical Bitbucket pull-request URL.', identity);
    let response;
    try {
        response = await api.asApp().requestBitbucket(requestPath);
    } catch (error) {
        console.error('Bitbucket pull-request URL request threw an error.', {
            ...identity,
            error: error.message
        });
        throw error;
    }
    if (!response.ok) {
        console.error('Bitbucket pull-request URL lookup failed.', {
            ...identity,
            status: response.status
        });
        throw new Error(
            `Bitbucket returned ${response.status} while resolving the pull-request URL.`
        );
    }

    const pullRequest = await response.json();
    const href = pullRequest?.links?.html?.href || null;
    try {
        const canonicalUrl = getCanonicalPullRequestUrl(pullRequest, record);
        const authorProfile = resolveCanonicalBitbucketProfile(pullRequest.author);
        const authorProfileUrl = authorProfile.url;
        const authorDisplayName = typeof pullRequest.author?.display_name === 'string'
        ? pullRequest.author.display_name.trim()
        : null;
        console.info('Resolved canonical Bitbucket pull-request URL.', {
            ...identity,
            canonicalUrl,
            authorProfileStatus: authorProfile.status
        });
        return {
            canonicalUrl,
            authorProfileUrl,
            authorDisplayName,
            authorProfileLookupComplete: true
        };
    } catch (error) {
        console.error('Bitbucket returned an unusable pull-request URL.', {
            ...identity,
            returnedUrl: href,
            error: error.message
        });
        throw error;
    }
}

async function fetchDiffstat(record) {
    if (!isValidIdentity(record)) {
        throw new Error('Invalid Bitbucket repository or pull request identity.');
    }

    const {
        canonicalUrl,
        authorProfileUrl,
        authorDisplayName,
        authorProfileLookupComplete
    } = await fetchPullRequestMetadata(record);
    let requestPath = route`/2.0/repositories/${record.workspace}/${record.repoSlug}/pullrequests/${record.pullRequestId}/diffstat`;
    const changedFiles = [];

    while (requestPath) {
        const response = await api.asApp().requestBitbucket(requestPath);
        if (!response.ok) {
            throw new Error(`Bitbucket returned ${response.status} for this pull request.`);
        }

        const result = await response.json();
        if (!Array.isArray(result.values)) {
            throw new Error('Bitbucket returned an invalid diffstat response.');
        }

        changedFiles.push(...result.values);
        requestPath = result.next ? routeFromAbsolute(result.next) : null;
    }

    return {
        ...record,
        canonicalUrl,
        authorProfileUrl,
        authorDisplayName,
        authorProfileLookupComplete,
        success: true,
        changedFiles
    };
}

async function sendToJira(payload) {
    const jiraUrl = process.env.JIRA_WEBTRIGGER_URL;
    const secret = process.env.BITBUCKET_WEBHOOK_SECRET;

    if (!jiraUrl || !secret) {
        throw new Error('Missing Jira web trigger URL or shared secret.');
    }

    let parsedUrl;
    try {
        parsedUrl = new URL(jiraUrl);
    } catch (error) {
        throw new Error('JIRA_WEBTRIGGER_URL is not a valid URL.');
    }
    if (parsedUrl.protocol !== 'https:') {
        throw new Error('JIRA_WEBTRIGGER_URL must use HTTPS.');
    }

    const response = await fetch(parsedUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${secret}`
        },
        body: JSON.stringify(payload)
    });

    if (!response.ok) {
        throw new Error(`Jira data receiver returned ${response.status}.`);
    }
}

async function run(event) {
    const record = {
        pullRequestId: event.pullrequest.id,
        workspace: event.workspace.slug,
        repoSlug: event.repository.slug,
        repositoryUuid: event.repository.uuid || null
    };

    const result = await fetchDiffstat(record);
    await sendToJira(result);

    return {
        success: true,
        pullRequestId: record.pullRequestId,
        changedFiles: result.changedFiles
    };
}

async function backfill(request) {
    if (!isAuthorized(request)) {
        return {
            statusCode: 401,
            headers: { 'Content-Type': ['application/json'] },
            body: JSON.stringify({ error: 'Unauthorized' })
        };
    }

    const payload = parseRequestBody(request);
    if (
        !payload ||
        !/^[0-9a-f-]{36}$/i.test(String(payload.jobId || '')) ||
        !Array.isArray(payload.records) ||
        payload.records.length === 0 ||
        payload.records.length > MAX_BACKFILL_BATCH_SIZE ||
        payload.records.some(record => !isValidIdentity(record))
    ) {
        return {
            statusCode: 400,
            headers: { 'Content-Type': ['application/json'] },
            body: JSON.stringify({ error: 'Invalid backfill request' })
        };
    }

    try {
        const results = [];
        for (const record of payload.records) {
            try {
                results.push(await fetchDiffstat(record));
            } catch (error) {
                const message = String(error.message || 'Diffstat fetch failed').slice(0, 300);
                console.error('Bitbucket pull-request enrichment failed.', {
                    workspace: record.workspace,
                    repoSlug: record.repoSlug,
                    pullRequestId: record.pullRequestId,
                    error: message
                });
                results.push({
                    ...record,
                    success: false,
                    error: message
                });
            }
        }

        await sendToJira({ jobId: payload.jobId, records: results });

        return {
            statusCode: 200,
            headers: { 'Content-Type': ['application/json'] },
            body: JSON.stringify({ success: true, results })
        };
    } catch (error) {
        console.error('Bitbucket historical backfill failed:', error);
        return {
            statusCode: 502,
            headers: { 'Content-Type': ['application/json'] },
            body: JSON.stringify({ error: 'Could not deliver backfill results to Jira.' })
        };
    }
}

exports.run = run;
exports.backfill = backfill;
exports.getCanonicalPullRequestUrl = getCanonicalPullRequestUrl;
exports.getCanonicalBitbucketProfileUrl = getCanonicalBitbucketProfileUrl;
