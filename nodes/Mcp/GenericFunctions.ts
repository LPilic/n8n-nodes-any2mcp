import {
	IExecuteFunctions,
	ILoadOptionsFunctions,
	IHttpRequestOptions,
	IDataObject,
} from 'n8n-workflow';

// ─── Auth helpers ───────────────────────────────────────────────

export function getAuthHeaders(credentials: IDataObject): Record<string, string> {
	const authType = credentials.authType as string;
	if (authType === 'bearer') {
		return { Authorization: `Bearer ${credentials.token as string}` };
	}
	if (authType === 'customHeader') {
		return { [credentials.headerName as string]: credentials.headerValue as string };
	}
	return {};
}

// ─── MCP Streamable HTTP transport ──────────────────────────────

export async function mcpHttpRequest(
	ctx: IExecuteFunctions | ILoadOptionsFunctions,
	url: string,
	method: string,
	params: IDataObject,
): Promise<IDataObject> {
	const credentials = await ctx.getCredentials('mcpApi');
	const authHeaders = getAuthHeaders(credentials);

	const body = {
		jsonrpc: '2.0',
		id: 1,
		method,
		params,
	};

	const options: IHttpRequestOptions = {
		method: 'POST',
		url,
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json',
			...authHeaders,
		},
		body,
		json: true,
	};

	const response = await ctx.helpers.httpRequest(options);
	if (response.error) {
		throw new Error(`MCP error ${response.error.code}: ${response.error.message}`);
	}
	return response.result as IDataObject;
}

// ─── MCP SSE transport ──────────────────────────────────────────

export async function mcpSseDiscover(
	ctx: ILoadOptionsFunctions,
	sseUrl: string,
): Promise<IDataObject[]> {
	const credentials = await ctx.getCredentials('mcpApi');
	const authHeaders = getAuthHeaders(credentials);

	// SSE endpoint returns an event stream; the first message should contain
	// the endpoint URL. We do a GET to fetch available info, then POST to that endpoint.
	// For simplicity in loadOptions we try the /tools/list path via POST to the base URL.
	const baseUrl = sseUrl.replace(/\/sse\/?$/, '');
	const body = {
		jsonrpc: '2.0',
		id: 1,
		method: 'tools/list',
		params: {},
	};

	const options: IHttpRequestOptions = {
		method: 'POST',
		url: baseUrl,
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json',
			...authHeaders,
		},
		body,
		json: true,
	};

	try {
		const response = await ctx.helpers.httpRequest(options);
		if (response.result && (response.result as IDataObject).tools) {
			return ((response.result as IDataObject).tools as IDataObject[]) || [];
		}
		return [];
	} catch {
		return [];
	}
}

// ─── OpenAPI spec parsing ───────────────────────────────────────

interface OpenApiTool {
	name: string;
	description: string;
	method: string;
	path: string;
	parameters: Array<{
		name: string;
		in: string;
		required: boolean;
		type: string;
		description: string;
	}>;
	requestBody?: IDataObject;
}

export async function fetchOpenApiTools(
	ctx: ILoadOptionsFunctions,
	specUrl: string,
): Promise<OpenApiTool[]> {
	const credentials = await ctx.getCredentials('mcpApi');
	const authHeaders = getAuthHeaders(credentials);

	const options: IHttpRequestOptions = {
		method: 'GET',
		url: specUrl,
		headers: { ...authHeaders },
		json: true,
	};

	const spec = await ctx.helpers.httpRequest(options);
	return parseOpenApiSpec(spec);
}

export function parseOpenApiSpec(spec: IDataObject): OpenApiTool[] {
	const tools: OpenApiTool[] = [];
	const paths = spec.paths as IDataObject;
	if (!paths) return tools;

	for (const [path, methods] of Object.entries(paths)) {
		if (!methods || typeof methods !== 'object') continue;
		for (const [method, operation] of Object.entries(methods as IDataObject)) {
			if (!['get', 'post', 'put', 'patch', 'delete'].includes(method)) continue;
			const op = operation as IDataObject;
			const operationId = (op.operationId as string) || `${method}_${path.replace(/[^a-zA-Z0-9]/g, '_')}`;
			const description = (op.summary as string) || (op.description as string) || operationId;

			const params: OpenApiTool['parameters'] = [];
			if (Array.isArray(op.parameters)) {
				for (const p of op.parameters) {
					const param = p as IDataObject;
					const schema = param.schema as IDataObject | undefined;
					params.push({
						name: param.name as string,
						in: param.in as string,
						required: (param.required as boolean) || false,
						type: schema?.type as string || 'string',
						description: (param.description as string) || '',
					});
				}
			}

			tools.push({
				name: operationId,
				description,
				method: method.toUpperCase(),
				path,
				parameters: params,
				requestBody: op.requestBody as IDataObject | undefined,
			});
		}
	}
	return tools;
}

// ─── OpenAPI execution ──────────────────────────────────────────

export async function executeOpenApiTool(
	ctx: IExecuteFunctions,
	baseUrl: string,
	tool: OpenApiTool,
	params: IDataObject,
): Promise<IDataObject> {
	const credentials = await ctx.getCredentials('mcpApi');
	const authHeaders = getAuthHeaders(credentials);

	// Replace path parameters
	let resolvedPath = tool.path;
	for (const p of tool.parameters) {
		if (p.in === 'path' && params[p.name] !== undefined) {
			resolvedPath = resolvedPath.replace(`{${p.name}}`, encodeURIComponent(String(params[p.name])));
			delete params[p.name];
		}
	}

	// Separate query params
	const queryParams: IDataObject = {};
	for (const p of tool.parameters) {
		if (p.in === 'query' && params[p.name] !== undefined) {
			queryParams[p.name] = params[p.name];
			delete params[p.name];
		}
	}

	const url = baseUrl.replace(/\/$/, '') + resolvedPath;
	const hasBody = ['POST', 'PUT', 'PATCH'].includes(tool.method);

	const options: IHttpRequestOptions = {
		method: tool.method as 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
		url,
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json',
			...authHeaders,
		},
		qs: queryParams,
		json: true,
	};

	if (hasBody && Object.keys(params).length > 0) {
		options.body = params;
	}

	const response = await ctx.helpers.httpRequest(options);
	if (typeof response === 'object' && response !== null) {
		return response as IDataObject;
	}
	return { result: response };
}
