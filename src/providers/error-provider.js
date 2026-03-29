class ErrorProvider {
  async createResponse() {
    const error = new Error('Network is unreachable.');
    error.name = 'APIConnectionError';
    error.code = 'ENETUNREACH';
    throw error;
  }
}

module.exports = {
  ErrorProvider
};
