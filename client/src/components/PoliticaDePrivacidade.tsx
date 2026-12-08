import { Link } from "wouter";

// A Política de Privacidade da Marquesa Global Match, em documento próprio.
//
// Desde 29/11/2026 a base é o texto da Cris (assessoria jurídica), "Política de
// Privacidade — Marquesa Global Match", enviado ao Roberto em 26/11/2026: a
// estrutura, as seções e as frases são dela. Por decisão do Roberto de 29/11:
// - os campos entre colchetes foram preenchidos com o que ele respondeu à Cris
//   em 26/11 (regiões dos fornecedores; vigência no dia da publicação); o
//   Encarregado segue com o canal wrw@wrwglobal.org (Termo Geral, 7.1) até a
//   Glenda indicar o nome;
// - três frases foram corrigidas para o que o código faz: a legenda ao vivo é
//   do navegador (não vai ao Gemini), a Google Agenda não consulta a
//   disponibilidade e a amostra do perfil de voz sai na hora, não "em até 30
//   dias";
// - os detalhes já conferidos da versão provisória (25 e 26/11) entraram nas
//   seções dela, para a Cris revisar.
// A lista exata das mudanças sobre o texto dela está na PR que trouxe esta
// versão.
//
// É só a página. NÃO é versão de termo em `document_versions`: publicar uma
// versão nova de termo pelo scripts/publicar-documento.mjs revoga aceites, e a
// política não tem aceite próprio (o cadastro só aponta para ela).
//
// Desde 29/11/2026 a exclusão da conta tem 30 dias de arrependimento e pergunta
// o motivo da saída (seção 8, "Exclusão da conta"). Mudou o que o código faz com um dado (prazo, fornecedor, região, escopo da
// Google, quem vê o quê)? Mude a frase daqui na mesma PR e avise a Cris. Fica
// em pt-BR fixo, como o resto da LegalPage: o documento jurídico só existe em
// português (client/CLAUDE.md).

export const VERSAO_DA_POLITICA = "Versão 1.0, vigente a partir de 30/11/2026.";

const LINK = "text-[#c98f70] underline";

function Secao({ id, titulo, children }: { id: string; titulo: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-titulo`} className="space-y-3 pt-6">
      <h2 id={`${id}-titulo`} className="text-lg font-bold text-white">{titulo}</h2>
      {children}
    </section>
  );
}

function Item({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <li>
      <strong className="text-white/80">{titulo}</strong> {children}
    </li>
  );
}

function Lista({ children }: { children: React.ReactNode }) {
  return <ul className="list-disc space-y-2 pl-5">{children}</ul>;
}

function Citacao({ children }: { children: React.ReactNode }) {
  return <blockquote className="border-l-2 border-white/15 pl-4 italic text-white/50">{children}</blockquote>;
}

function Tabela({ colunas, linhas }: { colunas: string[]; linhas: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr>
            {colunas.map(c => (
              <th key={c} scope="col" className="border-b border-white/15 py-2 pr-4 font-semibold text-white/80">{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {linhas.map((linha, i) => (
            <tr key={i}>
              {linha.map((celula, j) => (
                <td key={j} className="border-b border-white/10 py-2 pr-4 align-top">{celula}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const EMAIL_DO_ENCARREGADO = "wrw@wrwglobal.org";

function EmailDoEncarregado() {
  return <a href={`mailto:${EMAIL_DO_ENCARREGADO}`} className={LINK}>{EMAIL_DO_ENCARREGADO}</a>;
}

const SUMARIO: Array<[string, string]> = [
  ["quem-somos", "1. Quem somos e a quem esta Política se aplica"],
  ["dados", "2. Quais dados tratamos"],
  ["finalidades", "3. Para que usamos os dados e com qual base legal"],
  ["compartilhamento", "4. Com quem compartilhamos"],
  ["ia", "5. Recursos de inteligência artificial"],
  ["transferencia", "6. Transferência internacional de dados"],
  ["seguranca", "7. Segurança"],
  ["retencao", "8. Por quanto tempo guardamos"],
  ["direitos", "9. Seus direitos"],
  ["cookies", "10. Cookies e armazenamento no navegador"],
  ["alteracoes", "11. Alterações desta Política"],
  ["lei", "12. Lei aplicável e contato"],
];

export function PoliticaDePrivacidade() {
  return (
    <div lang="pt-BR" className="space-y-4">
      <p className="rounded-lg border border-[#c98f70]/30 bg-[#c98f70]/10 px-4 py-3 text-white/80">
        {VERSAO_DA_POLITICA}
      </p>

      <nav aria-label="Sumário">
        <ol className="space-y-1 text-white/50">
          {SUMARIO.map(([id, titulo]) => (
            <li key={id}><a href={`#${id}`} className="hover:text-white">{titulo}</a></li>
          ))}
        </ol>
      </nav>

      <Secao id="quem-somos" titulo="1. Quem somos e a quem esta Política se aplica">
        <p>
          A Marquesa Global Match é uma plataforma de oportunidades de negócio mantida pela GK
          Gestão Administrativa e de Negócios Ltda., CNPJ 62.982.808/0001-79, com sede na QNA 42,
          Setor A Norte, Lote 13, Loja 02, Taguatinga Norte, Brasília/DF, CEP 72.110-420
          ("Marquesa Global Match", "nós").
        </p>
        <p>
          A GK é a controladora dos dados pessoais tratados na plataforma, nos termos da Lei nº
          13.709/2018 (Lei Geral de Proteção de Dados – LGPD). Esta Política vale para usuárias e
          usuários cadastrados, embaixadoras, consultoras, parceiros comerciais, participantes de
          reuniões e salas de vídeo e empresas cujos dados nos sejam enviados por entidades
          conveniadas.
        </p>
        <p id="encarregado">
          Encarregado pelo tratamento de dados (DPO): o canal é o e-mail <EmailDoEncarregado />{" "}
          (Termo Geral, cláusula 7.1), e a identidade do Encarregado será divulgada nesta página
          (cláusula 7.21). É por esse canal que você exerce seus direitos e tira dúvidas sobre esta
          Política. Para questões técnicas, cobranças ou a conta, o suporte é{" "}
          <a href="mailto:support@wrwglobal.org" className={LINK}>support@wrwglobal.org</a>.
        </p>
        <p>
          Esta Política integra o{" "}
          <Link href="/termos"><span className={`${LINK} cursor-pointer`}>Termo Geral de Uso, Proteção de Dados e Intermediação Digital</span></Link>.
          Em caso de conflito sobre tratamento de dados pessoais, prevalece esta Política.
        </p>
      </Secao>

      <Secao id="dados" titulo="2. Quais dados tratamos">
        <p>Tratamos apenas os dados necessários para cada funcionalidade que você usa.</p>
        <Lista>
          <Item titulo="Cadastro e perfil:">
            nome, e-mail, telefone, país, empresa, cargo, foto, senha (guardada de forma cifrada:
            só um resumo criptográfico dela, nunca o texto), as ofertas e necessidades de negócio
            que você cadastra, a declaração de que você é maior de idade e o registro do aceite do
            Termo Geral (versão e data). No cruzamento de perfis, o seu nome só aparece para a
            outra pessoa depois do interesse mútuo; antes disso, uma pessoa da equipe (o
            distribuidor) pode ler os dois perfis para conferir se o encontro faz sentido, e essa
            leitura fica registrada.
          </Item>
          <Item titulo="Contatos da sua rede privada:">
            os dados que você insere sobre pessoas que conhece (nome, empresa, cargo, telefone,
            e-mail, redes sociais, foto, cartão de visita e o que cada uma possui e procura). Todo
            contato nasce privado e só você o vê. Se você marcar um contato como "Autorizadas
            (Ouro)", as contas Ouro (que incluem a administração e a presidência da plataforma)
            podem ler, desse contato, o nome, cargo, empresa, localização, etiquetas e o que ele
            possui e procura (nunca telefone, e-mail, redes sociais, foto, cartão nem as suas
            anotações), e cada leitura fica registrada. Quando o termo de acesso Ouro estiver
            publicado na plataforma, essa leitura passa a depender também da sua autorização a
            ele. Você é responsável por ter fundamento para inserir dados de terceiros (Termo
            Geral, cláusula 7.5).
          </Item>
          <Item titulo="Login com Google:">
            se você entrar com a sua conta Google, a Marquesa Global Match recebe apenas o seu
            e-mail e um identificador da conta Google (escopos <code>openid</code> e{" "}
            <code>email</code>), usados somente para o login. Não recebemos a sua senha e não temos
            acesso a outros dados da sua conta Google. Você pode desligar essa opção no seu Perfil.
          </Item>
          <Item titulo="Google Agenda:">
            se você conectar a sua agenda, a plataforma cria, altera e exclui, na sua agenda
            principal, apenas os eventos das reuniões e dos lembretes que você marca aqui, com os
            convidados que você escolhe. Não lemos, alteramos nem apagamos outros eventos. A
            permissão que o Google mostra na tela de autorização (<code>calendar.events</code>) é
            mais larga do que esse uso. A conexão também pede o identificador e o e-mail da conta
            Google (escopos <code>openid</code> e <code>email</code>), para você saber qual conta
            ligou. A autorização fica guardada cifrada e é revogada quando você desconecta ou
            exclui a conta.
          </Item>
          <Item titulo="Reuniões:">
            quando você grava uma reunião, tratamos o áudio, a transcrição e o resumo gerados pela
            IA (ver seção 5). Também pode virar reunião um documento (PDF ou fotos de um texto) ou
            um vídeo público do YouTube (guardamos o link, a transcrição e o resumo, nunca o
            vídeo). A reunião é sua e nasce visível só para você. Ela passa a ser lida também por
            quem você escolhe: quem abre o link de compartilhamento, se você o ligar; quem recebe o
            resumo por e-mail que você envia; os participantes que você convida para a reunião; e
            os membros da equipe da pasta onde a reunião está. Participantes e membros leem a
            reunião pronta e não podem mudá-la; tirar a reunião da pasta, remover a pessoa ou
            mandar a reunião para a lixeira corta esse acesso.
          </Item>
          <Item titulo="Cópia do áudio no seu aparelho:">
            enquanto uma gravação está sendo enviada, cada parte do áudio fica guardada no
            navegador do seu aparelho, para não se perder se a internet cair, e sai de lá quando o
            servidor confirma que a recebeu. Sair da conta ou excluí-la apaga essas cópias. O
            arquivo de áudio que você baixa fica no seu aparelho e não é apagado quando você exclui
            a reunião ou a conta.
          </Item>
          <Item titulo="Perfil de voz:">
            amostra da sua voz, gravada por você com consentimento específico, para que a IA
            reconheça quem fala nas suas reuniões. A voz usada para identificar uma pessoa é dado
            pessoal sensível (dado biométrico) e recebe as proteções da seção 5.
          </Item>
          <Item titulo="Sala de vídeo:">
            nome de exibição, horários de entrada e saída e, quando a organizadora gravar, o áudio
            da sala. A sala não grava imagem.
          </Item>
          <Item titulo="Dados recebidos de entidades conveniadas:">
            federações e associações conveniadas nos enviam o cadastro de suas empresas
            associadas: nome, CNPJ, telefone, e-mail, atividade (CNAE) e o que cada empresa oferece
            e procura. Detalhes na seção 4.
          </Item>
          <Item titulo="Documentos e arquivos:">
            fotos, documentos e gravações que você envia, inclusive nas oportunidades, na sala de
            negociação (com o aceite do acordo de confidencialidade) e na verificação de
            identidade, cujo documento é lido pela IA para comparar os dados com o que você
            declarou.
          </Item>
          <Item titulo="Mensagens:">
            as mensagens que você troca com outros membros e na sala de negociação, que as outras
            partes da sala veem.
          </Item>
          <Item titulo="Face ID e digital:">
            o reconhecimento do rosto ou da digital é feito pelo seu aparelho. A plataforma recebe
            só uma chave pública e o identificador da chave de acesso, nunca a imagem do rosto, a
            digital ou qualquer outro dado biométrico.
          </Item>
          <Item titulo="Dados técnicos:">
            endereço IP, data e hora de acesso, dispositivo e navegador, e registros de acesso, que
            guardamos por no mínimo 6 meses por exigência do Marco Civil da Internet (Lei nº
            12.965/2014, art. 15).
          </Item>
        </Lista>
        <p id="menores">
          A plataforma não se destina a menores de 18 anos (Termo Geral, cláusula 3.4), e o
          cadastro pede essa declaração.
        </p>
      </Secao>

      <Secao id="finalidades" titulo="3. Para que usamos os dados e com qual base legal">
        <p>Cada tratamento tem uma finalidade e uma base legal da LGPD. Não vendemos dados pessoais.</p>
        <Tabela
          colunas={["Finalidade", "Base legal (LGPD)"]}
          linhas={[
            ["Criar e manter sua conta, inclusive login com Google", "Execução de contrato (art. 7º, V)"],
            ["Cruzar ofertas e necessidades e sugerir oportunidades de negócio (matching por IA)", "Execução de contrato (art. 7º, V)"],
            ["Gravar, transcrever e resumir reuniões e salas de vídeo a pedido da organizadora", "Execução de contrato (art. 7º, V) e legítimo interesse quanto aos demais participantes, que são avisados antes (art. 7º, IX)"],
            ["Perfil de voz", "Consentimento específico e destacado (art. 11, I)"],
            ["Integrar a Google Agenda", "Execução de contrato, a seu pedido (art. 7º, V)"],
            ["Receber e usar a base de associados de entidades conveniadas", "Legítimo interesse, com aviso prévio e direito de recusa (art. 7º, IX, e art. 10)"],
            ["Calcular e cobrar comissões sobre negócios concluídos", "Execução de contrato (art. 7º, V)"],
            ["Enviar e-mails da plataforma (confirmações, avisos, convites)", "Execução de contrato (art. 7º, V)"],
            ["Guardar registros de acesso e cumprir obrigações legais e fiscais", "Obrigação legal (art. 7º, II)"],
            ["Segurança, prevenção a fraude e defesa em processos", "Legítimo interesse e exercício regular de direitos (art. 7º, VI e IX)"],
          ]}
        />
        <p>O consentimento pode ser retirado a qualquer momento, sem afetar o que foi feito antes.</p>
      </Secao>

      <Secao id="compartilhamento" titulo="4. Com quem compartilhamos">
        <p>
          <strong className="text-white/80">Com outros usuários.</strong> As oportunidades aparecem
          para os demais usuários sem seus dados de contato. Seu contato só é revelado à outra
          parte quando você autoriza, por meio da embaixadora, consultora ou entidade responsável
          pela conexão.
        </p>
        <p>
          <strong className="text-white/80">Dados recebidos de entidades conveniadas.</strong>{" "}
          Federações e associações conveniadas podem nos enviar o cadastro de suas empresas
          associadas, depois de avisá-las e dar a elas a chance de recusar. Nesses casos:
        </p>
        <Lista>
          <li>o CNPJ, o telefone e o e-mail ficam cifrados e só a própria entidade os vê, um
            registro por vez, com registro de quem consultou e quando; o telefone e o e-mail só
            chegam a quem pediu o contato depois que a empresa autoriza, por meio da entidade, e
            essa revelação também fica registrada;</li>
          <li>os demais membros veem apenas "membro da associação [X]", a atividade e as ofertas e
            necessidades, e pedem o contato por intermédio da entidade;</li>
          <li>a empresa pode ativar a própria conta por um link enviado a ela, passando a ser
            usuária nos termos desta Política;</li>
          <li>a empresa pode, a qualquer tempo, pedir à entidade ou a nós a exclusão do seu
            cadastro.</li>
        </Lista>
        <p>
          O papel de cada parte (quem decide o que é feito com os dados) e as obrigações de
          segurança constam do convênio firmado com cada entidade.
        </p>
        <p>
          <strong className="text-white/80">Com fornecedores (operadores).</strong> Usamos os
          fornecedores abaixo, que tratam dados apenas para prestar o serviço contratado, sob
          obrigações de segurança e confidencialidade.
        </p>
        <Tabela
          colunas={["Fornecedor", "O que faz", "Onde os dados podem ser tratados"]}
          linhas={[
            ["Render", "Hospeda o aplicativo (servidores)", "Estados Unidos"],
            ["Aiven", "Banco de dados", "Estados Unidos"],
            ["Backblaze B2", "Armazena arquivos: gravações, fotos e documentos", "Estados Unidos"],
            ["Resend", "Envia os e-mails da plataforma", "Brasil (São Paulo)"],
            ["Google (Gemini)", "IA: transcrição, leitura de documentos, resumo e reconhecimento do perfil de voz, em plano pago no qual o Google não usa os dados para treinar seus modelos", "Pode ser fora do Brasil"],
            ["Google (Agenda e login)", "Cria os eventos que você marca e permite entrar com a conta Google", "Pode ser fora do Brasil"],
            ["Daily", "Sala de vídeo, quando esse recurso estiver disponível", "Brasil (São Paulo)"],
          ]}
        />
        <p>
          As fontes de letra da página também são carregadas dos servidores do Google, que recebem
          o endereço IP do seu navegador.
        </p>
        <p>
          <strong className="text-white/80">Com autoridades.</strong> Quando houver ordem judicial,
          requisição de autoridade competente ou obrigação legal.
        </p>
        <p>
          <strong className="text-white/80">Uso de dados do Google.</strong> O uso e a
          transferência de informações recebidas das APIs do Google seguem a Política de Dados do
          Usuário dos Serviços de API do Google (Google API Services User Data Policy), inclusive os
          requisitos de Uso Limitado (Limited Use). Não usamos dados da sua conta Google para
          publicidade nem para treinar modelos de IA.
        </p>
      </Secao>

      <Secao id="ia" titulo="5. Recursos de inteligência artificial">
        <p>
          A IA da plataforma é o Google Gemini, contratado em plano pago no qual, conforme os termos
          do Google, os dados enviados não são usados para treinar os modelos do Google. Os dados
          podem ser processados fora do Brasil (seção 6).
        </p>
        <p>
          <strong className="text-white/80">Gravações de reuniões e salas de vídeo.</strong> Só a
          organizadora pode gravar, e todos os participantes são avisados antes. Na sala de vídeo
          grava-se apenas o áudio. O áudio é enviado ao Gemini para gerar a transcrição e o resumo,
          inclusive em áudio. A gravação fica na conta da organizadora. O aviso que a plataforma
          mostra antes de gravar diz:
        </p>
        <Citacao>
          Somente grave com o consentimento de todas as pessoas. O áudio é transcrito pela IA do
          Google (Gemini), que pode processá-lo fora do Brasil e separar as falas por pessoa. O
          áudio e a transcrição ficam na sua conta até você excluir a reunião ou encerrar a conta. Só você
          acessa, a menos que ligue o link de compartilhamento da reunião (o que pede nova
          autorização de quem falou). A administração da Marquesa Global Match só acessa gravações
          por motivo justificado, registrado antes do acesso, e a organizadora é informada da data
          de cada consulta.
        </Citacao>
        <p>
          <strong className="text-white/80">Legenda ao vivo.</strong> A legenda ao vivo não passa
          pelo Gemini: ela usa o reconhecimento de voz do próprio navegador. No Google Chrome, o
          áudio pode ser enviado aos servidores do Google para ser convertido em texto. A legenda
          não é guardada pela Marquesa Global Match e desaparece ao fim da reunião.
        </p>
        <p id="administracao">
          <strong className="text-white/80">Acesso da administração.</strong> A administração da
          Marquesa Global Match (administradoras e presidência, nunca uma conta Ouro sem cargo) só
          acessa gravações por motivo justificado (por exemplo, suporte pedido pela organizadora,
          apuração de denúncia, segurança, obrigação legal ou ordem de autoridade), registrado antes
          do acesso. A organizadora é informada da data de cada consulta, no detalhe da reunião. A
          administração nunca vê, por esse caminho, a rede particular de contatos nem a amostra do
          perfil de voz. A reunião gravada antes de o aviso de gravação anunciar essa consulta fica
          fechada à administração.
        </p>
        <p><strong className="text-white/80">Perfil de voz.</strong> É opcional e depende do seu consentimento específico. Funciona assim:</p>
        <Lista>
          <li>você grava uma amostra curta da sua voz;</li>
          <li>para reconhecer você, a amostra é enviada ao Gemini junto com cada trecho das suas
            reuniões (numa reunião de 1 hora, cerca de 6 vezes), e pode ser processada fora do
            Brasil;</li>
          <li>a amostra é usada apenas para reconhecer você nas suas reuniões, nunca para outra
            finalidade, e ninguém além de você a ouve, nem a administração;</li>
          <li>você pode apagar a amostra e retirar o consentimento a qualquer momento no seu
            Perfil; a partir daí ela deixa de ser enviada e é apagada dos nossos sistemas na hora,
            de forma definitiva.</li>
        </Lista>
        <p>
          <strong className="text-white/80">Matching e sugestões.</strong> A IA sugere oportunidades
          a partir das ofertas e necessidades cadastradas. As sugestões não obrigam ninguém, e a
          decisão de fazer negócio é sempre das pessoas envolvidas. Nada que a IA extrai de uma
          reunião ou de um documento entra sozinho: chega como sugestão, com a origem, e só entra no
          seu perfil ou na sua rede quando você confirma. Você pode pedir a revisão de qualquer
          decisão tomada unicamente de forma automatizada que afete seus interesses (art. 20 da
          LGPD).
        </p>
        <p>
          <strong className="text-white/80">Limites.</strong> Transcrições, resumos e reconhecimento
          de voz podem conter erros. Confira o conteúdo antes de usá-lo para fins importantes.
        </p>
      </Secao>

      <Secao id="transferencia" titulo="6. Transferência internacional de dados">
        <p>
          Alguns fornecedores da seção 4, entre eles o Google, podem tratar dados fora do Brasil.
          Essas transferências seguem o art. 33 da LGPD e a regulamentação da ANPD sobre
          transferência internacional, com base em cláusulas contratuais que garantem proteção
          equivalente à da lei brasileira.
        </p>
        <p>
          No caso do perfil de voz, você é informada de forma destacada, antes de consentir, de que
          a amostra pode ser processada fora do Brasil, e esse consentimento específico também
          fundamenta a transferência (art. 33, VIII).
        </p>
      </Secao>

      <Secao id="seguranca" titulo="7. Segurança">
        <p>
          Usamos conexão cifrada, senhas guardadas de forma cifrada, cifragem (AES-256-GCM) dos
          dados de contato recebidos de entidades conveniadas, dos dados sensíveis do cofre e da
          autorização da Google Agenda, controle de acesso por perfil e registro de quem acessa
          gravações e dados cifrados. Os arquivos só são entregues a quem está logado e é dono
          deles. Em caso de incidente de segurança que possa causar risco ou dano relevante,
          comunicaremos você e a ANPD (art. 48 da LGPD).
        </p>
      </Secao>

      <Secao id="retencao" titulo="8. Por quanto tempo guardamos">
        <Tabela
          colunas={["Dado", "Prazo"]}
          linhas={[
            ["Conta e perfil", "Enquanto a conta existir; com a exclusão pedida, a conta é desativada por 30 dias e depois é apagada"],
            ["Motivo da saída e comentário do pedido de exclusão", "Sem prazo, sem ligação com a conta"],
            ["Gravações, transcrições e resumos", "Até a organizadora apagar ou encerrar a conta"],
            ["Documentos de reunião e fotos e desenhos do resumo", "Até a organizadora os tirar, excluir a reunião ou encerrar a conta"],
            ["Reunião na lixeira", "30 dias; depois é apagada de vez"],
            ["Perfil de voz", "Até você apagar ou retirar o consentimento; a amostra é apagada na hora"],
            ["Base de entidade conveniada", "Durante o convênio, ou até a empresa pedir exclusão"],
            ["Registros de acesso", "Mínimo de 6 meses (Marco Civil da Internet)"],
            ["Sessão de acesso", "Até 90 dias desde o último uso, ou até você sair"],
            ["Dados de comissões e fiscais", "Pelo prazo exigido pela legislação fiscal e para defesa em processos"],
          ]}
        />
        <p id="exclusao">
          <strong className="text-white/80">Exclusão da conta.</strong> Você pede a exclusão pela
          página do seu perfil. A exclusão não é imediata: a conta é desativada na hora (some para as
          outras pessoas e todas as sessões são encerradas) e é guardada por 30 dias. Se você
          entrar de novo dentro desse prazo, o pedido é cancelado e a conta volta como estava.
          Passados os 30 dias, a exclusão apaga a conta e os dados ligados a ela: perfil, contatos,
          reuniões com os áudios e as transcrições, perfil de voz, mensagens, oportunidades, salas
          de negociação, verificação de identidade e os aceites dos termos, e revoga a conexão com a
          Google Agenda. Ficam só: os registros de acesso pelo prazo do Marco Civil; o registro dos
          consentimentos e das revogações do perfil de voz (data, hora, versão e texto, sem a voz);
          quatro tipos de registro de auditoria (a leitura dos contatos Ouro, a tentativa de usar
          uma sessão já encerrada e a lista e a consulta de reuniões pela administração); o motivo
          da saída que você escolhe ao pedir a exclusão e o comentário opcional, guardados desde o
          pedido sem ligação com a conta, para melhorar a plataforma (não escreva dados pessoais no
          comentário); e as
          referências à sua conta em registros de outras pessoas (por exemplo, quem aprovou a
          oportunidade de outro membro), só com um número interno, sem nome nem e-mail. Duas
          exceções técnicas: o arquivo da foto de perfil e os arquivos dos documentos de
          oportunidade saem do banco de dados, mas o arquivo em si fica no armazenamento, sem
          ligação com a conta; e, se o armazenamento recusar apagar um áudio na hora, o apagamento
          é tentado de novo automaticamente até sair. Os arquivos que você baixou e os resumos que
          enviou a outras pessoas ficam com quem os recebeu.
        </p>
      </Secao>

      <Secao id="direitos" titulo="9. Seus direitos">
        <p>
          Você pode, a qualquer momento e sem custo (art. 18 da LGPD): confirmar se tratamos seus
          dados e acessá-los; corrigir dados incompletos ou desatualizados; pedir anonimização,
          bloqueio ou exclusão de dados desnecessários; pedir a portabilidade; saber com quem
          compartilhamos; retirar consentimentos; e se opor a tratamento baseado em legítimo
          interesse.
        </p>
        <p>
          Muita coisa você faz na própria plataforma: editar o perfil, excluir contatos e reuniões,
          desligar o link de uma reunião, desligar o perfil de voz, desconectar a Google Agenda e
          excluir a conta. Para o resto, basta escrever para o Encarregado em <EmailDoEncarregado />.
          Respondemos em até 15 dias. Você também pode reclamar à Autoridade Nacional de Proteção de
          Dados (ANPD).
        </p>
      </Secao>

      <Secao id="cookies" titulo="10. Cookies e armazenamento no navegador">
        <p>
          Usamos apenas cookies e armazenamento local necessários para manter você conectada e para
          a segurança da plataforma. Não usamos cookies de publicidade nem de análise de audiência.
          Os cookies são:
        </p>
        <Lista>
          <li>o cookie de sessão, que mantém você conectada (inacessível a scripts da página);</li>
          <li>o cookie de quem acertou a senha de um link de reunião compartilhado;</li>
          <li>cookies de poucos minutos, cifrados, durante o login com Google e a conexão da Google Agenda.</li>
        </Lista>
        <p>
          O navegador também guarda, só no seu aparelho: preferências da tela (como o idioma), o
          histórico das suas buscas de reuniões, o rascunho do cadastro, a cópia das partes de uma
          gravação até o envio (seção 2) e o registro das gravações a encerrar. Sair da conta apaga
          a cópia das gravações.
        </p>
      </Secao>

      <Secao id="alteracoes" titulo="11. Alterações desta Política">
        <p>
          Podemos atualizar esta Política. Mudanças relevantes serão avisadas no aplicativo ou por
          e-mail antes de valer. Quando a mudança exigir novo consentimento, ele será pedido. A
          versão e a data ficam no topo desta página.
        </p>
      </Secao>

      <Secao id="lei" titulo="12. Lei aplicável e contato">
        <p>
          Aplica-se a lei brasileira. Dúvidas: Encarregado, <EmailDoEncarregado />. GK Gestão
          Administrativa e de Negócios Ltda., CNPJ 62.982.808/0001-79.
        </p>
      </Secao>
    </div>
  );
}
