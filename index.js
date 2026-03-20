const { McpApi } = require('./dist/credentials/McpApi.credentials');
const { Mcp } = require('./dist/nodes/Mcp/Mcp.node');

module.exports = {
	credentials: [McpApi],
	nodes: [Mcp],
};
