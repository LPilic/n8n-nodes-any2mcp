import {
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	INodePropertyOptions,
	IDataObject,
	NodeOperationError,
} from 'n8n-workflow';

import {
	mcpHttpRequest,
	mcpSseDiscover,
	fetchOpenApiTools,
	parseOpenApiSpec,
	executeOpenApiTool,
} from './GenericFunctions';

function pushMcpContent(returnData: INodeExecutionData[], result: IDataObject) {
	const content = result.content as Array<{ type: string; text?: string }> | undefined;
	if (content && Array.isArray(content)) {
		for (const c of content) {
			if (c.type === 'text' && c.text) {
				try {
					const parsed = JSON.parse(c.text);
					returnData.push({ json: (typeof parsed === 'object' && parsed !== null ? parsed : { result: parsed }) as IDataObject });
				} catch {
					returnData.push({ json: { text: c.text } });
				}
			} else {
				returnData.push({ json: c as unknown as IDataObject });
			}
		}
	} else {
		returnData.push({ json: result });
	}
}

export class Mcp implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Any2MCP',
		name: 'any2mcp',
		icon: 'file:mcp.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{ $parameter["connectionType"] + ": " + $parameter["toolName"] }}',
		description: 'Connect to any MCP server or OpenAPI spec and call tools',
		defaults: { name: 'Any2MCP' },
		inputs: ['main'],
		outputs: ['main'],
		usableAsTool: true,
		credentials: [
			{
				name: 'mcpApi',
				required: false,
			},
		],
		properties: [
			{
				displayName: 'Connection Type',
				name: 'connectionType',
				type: 'options',
				options: [
					{
						name: 'MCP (Streamable HTTP)',
						value: 'mcpHttp',
						description: 'Connect to an MCP server via Streamable HTTP (JSON-RPC POST)',
					},
					{
						name: 'MCP (SSE)',
						value: 'mcpSse',
						description: 'Connect to an MCP server via Server-Sent Events',
					},
					{
						name: 'OpenAPI Spec',
						value: 'openapi',
						description: 'Connect to any REST API via its OpenAPI/Swagger spec',
					},
				],
				default: 'mcpHttp',
				noDataExpression: true,
			},
			{
				displayName: 'Server URL',
				name: 'serverUrl',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'https://mcp-server.example.com/mcp',
				description: 'The MCP server endpoint URL',
				displayOptions: {
					show: { connectionType: ['mcpHttp', 'mcpSse'] },
				},
			},
			{
				displayName: 'Spec URL',
				name: 'specUrl',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'https://api.example.com/openapi.json',
				description: 'URL to the OpenAPI/Swagger JSON spec',
				displayOptions: {
					show: { connectionType: ['openapi'] },
				},
			},
			{
				displayName: 'Base URL',
				name: 'baseUrl',
				type: 'string',
				default: '',
				placeholder: 'https://api.example.com',
				description: 'Base URL for API calls (leave empty to use spec\'s servers[0])',
				displayOptions: {
					show: { connectionType: ['openapi'] },
				},
			},
			{
				displayName: 'Tool',
				name: 'toolName',
				type: 'options',
				typeOptions: {
					loadOptionsMethod: 'getTools',
					loadOptionsDependsOn: ['connectionType', 'serverUrl', 'specUrl'],
				},
				default: '',
				required: true,
				description: 'The tool/operation to call',
			},
			{
				displayName: 'Parameters (JSON)',
				name: 'toolParams',
				type: 'json',
				default: '{}',
				description: 'JSON object of parameters to pass to the tool',
			},
		],
	};

	methods = {
		loadOptions: {
			async getTools(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const connectionType = this.getNodeParameter('connectionType', '') as string;

				if (connectionType === 'mcpHttp') {
					const serverUrl = this.getNodeParameter('serverUrl', '') as string;
					if (!serverUrl) return [{ name: '(enter server URL first)', value: '' }];
					try {
						const result = await mcpHttpRequest(this, serverUrl, 'tools/list', {});
						const tools = (result.tools as Array<{ name: string; description?: string }>) || [];
						if (tools.length === 0) return [{ name: '(no tools found)', value: '' }];
						return tools.map((t) => ({
							name: t.description ? `${t.name} - ${t.description}` : t.name,
							value: t.name,
						}));
					} catch (error) {
						return [{ name: `(error: ${(error as Error).message})`, value: '' }];
					}
				}

				if (connectionType === 'mcpSse') {
					const serverUrl = this.getNodeParameter('serverUrl', '') as string;
					if (!serverUrl) return [{ name: '(enter server URL first)', value: '' }];
					try {
						const tools = await mcpSseDiscover(this, serverUrl);
						if (tools.length === 0) return [{ name: '(no tools found)', value: '' }];
						return tools.map((t) => ({
							name: (t.description as string) ? `${t.name as string} - ${t.description as string}` : (t.name as string),
							value: t.name as string,
						}));
					} catch (error) {
						return [{ name: `(error: ${(error as Error).message})`, value: '' }];
					}
				}

				if (connectionType === 'openapi') {
					const specUrl = this.getNodeParameter('specUrl', '') as string;
					if (!specUrl) return [{ name: '(enter spec URL first)', value: '' }];
					try {
						const tools = await fetchOpenApiTools(this, specUrl);
						if (tools.length === 0) return [{ name: '(no operations found)', value: '' }];
						return tools.map((t) => ({
							name: `${t.method} ${t.path} - ${t.description}`,
							value: t.name,
						}));
					} catch (error) {
						return [{ name: `(error: ${(error as Error).message})`, value: '' }];
					}
				}

				return [{ name: '(select connection type)', value: '' }];
			},
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];
		const connectionType = this.getNodeParameter('connectionType', 0) as string;

		// Cache OpenAPI spec for all items
		let openApiSpec: ReturnType<typeof parseOpenApiSpec> | undefined;
		let openApiBaseUrl = '';

		if (connectionType === 'openapi') {
			const specUrl = this.getNodeParameter('specUrl', 0) as string;
			const credentials = await this.getCredentials('mcpApi');
			const authHeaders: Record<string, string> = {};
			const authType = credentials.authType as string;
			if (authType === 'bearer') {
				authHeaders.Authorization = `Bearer ${credentials.token as string}`;
			} else if (authType === 'customHeader') {
				authHeaders[credentials.headerName as string] = credentials.headerValue as string;
			}
			const spec = await this.helpers.httpRequest({
				method: 'GET',
				url: specUrl,
				headers: authHeaders,
				json: true,
			});
			openApiSpec = parseOpenApiSpec(spec);
			openApiBaseUrl = (this.getNodeParameter('baseUrl', 0) as string) || '';
			if (!openApiBaseUrl && spec.servers && Array.isArray(spec.servers) && spec.servers.length > 0) {
				openApiBaseUrl = (spec.servers[0] as { url: string }).url;
			}
		}

		for (let i = 0; i < items.length; i++) {
			try {
				const toolName = this.getNodeParameter('toolName', i) as string;
				const toolParamsRaw = this.getNodeParameter('toolParams', i) as string;
				const toolParams = typeof toolParamsRaw === 'string' ? JSON.parse(toolParamsRaw || '{}') : toolParamsRaw;

				if (connectionType === 'mcpHttp') {
					const serverUrl = this.getNodeParameter('serverUrl', i) as string;
					const result = await mcpHttpRequest(this, serverUrl, 'tools/call', {
						name: toolName,
						arguments: toolParams,
					});
					pushMcpContent(returnData, result);

				} else if (connectionType === 'mcpSse') {
					const serverUrl = this.getNodeParameter('serverUrl', i) as string;
					const baseUrl = serverUrl.replace(/\/sse\/?$/, '');
					const result = await mcpHttpRequest(this, baseUrl, 'tools/call', {
						name: toolName,
						arguments: toolParams,
					});
					pushMcpContent(returnData, result);

				} else if (connectionType === 'openapi') {
					const tool = openApiSpec!.find((t) => t.name === toolName);
					if (!tool) {
						throw new NodeOperationError(this.getNode(), `Tool "${toolName}" not found in spec`, { itemIndex: i });
					}
					const result = await executeOpenApiTool(this, openApiBaseUrl, tool, { ...toolParams });
					if (Array.isArray(result)) {
						for (const item of result) {
							returnData.push({ json: (typeof item === 'object' && item !== null ? item : { value: item }) as IDataObject });
						}
					} else {
						returnData.push({ json: result });
					}
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}
				throw error;
			}
		}

		return [returnData];
	}
}
