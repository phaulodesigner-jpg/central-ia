// Execução local ou em servidor Node comum.
const app = require('./app');
const porta = Number(process.env.PORT || 3000);
app.listen(porta, () => console.log(`Central de agentes rodando em http://localhost:${porta}`));
