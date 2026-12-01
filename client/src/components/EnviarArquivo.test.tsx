import { useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "@/i18n";
import type { EscolhaDoIdioma } from "@shared/idioma-da-reuniao";
import { EnviarArquivo } from "./EnviarArquivo";

/**
 * "Enviar arquivo" na lista de Reuniões: a janela escolhe o arquivo e o idioma
 * e confere a caixa do aviso de gravação; o envio é do gravador, conferido em
 * pages/Meetings.importacao.test.tsx.
 */

const aoEnviar = vi.fn();
const aoVerAndamento = vi.fn();
const aoMudarIdioma = vi.fn();

type Opcoes = { avisoJaAceito?: boolean; enviando?: boolean; desligado?: boolean };

function Pagina({ avisoJaAceito = false, enviando = false, desligado = false }: Opcoes) {
  const [idioma, setIdioma] = useState<EscolhaDoIdioma>("pt-BR");
  return <EnviarArquivo aceitos="audio/*,.mp4" horasMax={12} idioma={idioma}
    aoMudarIdioma={novo => { aoMudarIdioma(novo); setIdioma(novo); }}
    avisoJaAceito={avisoJaAceito} enviando={enviando} desligado={desligado} aoEnviar={aoEnviar} aoVerAndamento={aoVerAndamento}/>;
}

beforeEach(() => {
  aoEnviar.mockReset();
  aoVerAndamento.mockReset();
  aoMudarIdioma.mockReset();
});
afterEach(async () => {
  await act(async () => { await i18n.changeLanguage("pt-BR"); });
});

function abrirJanela(opcoes: Opcoes = {}) {
  const tela = render(<Pagina {...opcoes}/>);
  fireEvent.click(screen.getByRole("button", { name: "Enviar arquivo" }));
  return { tela, janela: screen.getByRole("dialog", { name: "Enviar áudio ou vídeo" }) };
}
const video = (nome = "reuniao-privada.mp4") => new File([new Uint8Array(2_500_000)], nome, { type: "video/mp4" });
const escolher = (arquivo: File) => fireEvent.change(screen.getByTestId("entrada-do-arquivo"), { target: { files: [arquivo] } });
const enviar = () => fireEvent.click(screen.getByRole("button", { name: "Enviar" }));

describe("Enviar arquivo: a janela", () => {
  it("abre com os formatos e o teto, aceita os mesmos tipos do gravador e diz para baixar antes o que está no Zoom, no Meet ou no Drive", () => {
    const { janela } = abrirJanela();
    expect(within(janela).getByText(/Áudio ou vídeo \(MP3, M4A, MP4, MOV.*até 12 horas/)).toBeInTheDocument();
    expect(within(janela).getByText(/Se ele está no Zoom, no Meet ou no Drive, baixe primeiro/)).toBeInTheDocument();
    expect(screen.getByTestId("entrada-do-arquivo")).toHaveAttribute("accept", "audio/*,.mp4");
  });

  it("sem arquivo e sem a caixa, diz o que falta só depois da tentativa e não envia", () => {
    abrirJanela();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    enviar();
    expect(screen.getByText("Escolha o arquivo que você quer enviar.")).toBeInTheDocument();
    expect(screen.getByText("Marque a caixa de autorização antes de enviar o arquivo.")).toBeInTheDocument();
    expect(aoEnviar).not.toHaveBeenCalled();
  });

  it("com o arquivo e sem a caixa do aviso, não envia; com a caixa, envia o arquivo uma vez e fecha", () => {
    abrirJanela();
    const arquivo = video();
    escolher(arquivo);
    expect(screen.getByText("reuniao-privada.mp4").closest("p")).toHaveTextContent(/^reuniao-privada\.mp4 · 2,\d MB$/);
    enviar();
    expect(aoEnviar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox"));
    enviar();
    expect(aoEnviar).toHaveBeenCalledTimes(1);
    expect(aoEnviar).toHaveBeenCalledWith(arquivo);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("com o aviso já aceito na conta, mostra só o lembrete, com o aviso a um toque, e envia sem a caixa", () => {
    const { janela } = abrirJanela({ avisoJaAceito: true });
    expect(within(janela).queryByRole("checkbox")).not.toBeInTheDocument();
    expect(within(janela).getByText(/Lembrete: avise as pessoas presentes/)).toBeInTheDocument();
    expect(within(janela).getByText("Ver o aviso de gravação")).toBeInTheDocument();
    escolher(video());
    enviar();
    expect(aoEnviar).toHaveBeenCalledTimes(1);
  });

  it("trocar o arquivo envia o último, e fechar esquece o arquivo e a caixa", () => {
    abrirJanela();
    escolher(video("primeiro.mp4"));
    expect(screen.getByRole("button", { name: "Trocar arquivo" })).toBeInTheDocument();
    escolher(video("segundo.mp4"));
    expect(screen.queryByText("primeiro.mp4")).not.toBeInTheDocument();
    expect(screen.getByText("segundo.mp4")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(aoEnviar).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Enviar arquivo" }));
    expect(screen.queryByText("segundo.mp4")).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox")).not.toBeChecked();
  });

  it("o idioma escolhido vai para quem envia", () => {
    abrirJanela();
    expect(screen.getByLabelText("Idioma falado no arquivo")).toHaveValue("pt-BR");
    fireEvent.change(screen.getByLabelText("Idioma falado no arquivo"), { target: { value: "es" } });
    expect(aoMudarIdioma).toHaveBeenCalledWith("es");
    expect(screen.getByLabelText("Idioma falado no arquivo")).toHaveValue("es");
  });

  it("com um arquivo em envio, o botão leva ao andamento e não abre a janela", () => {
    render(<Pagina enviando/>);
    expect(screen.queryByRole("button", { name: "Enviar arquivo" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Acompanhar envio" }));
    expect(aoVerAndamento).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("com o gravador ocupado, o botão fica desligado, e a janela já aberta não envia", () => {
    const { tela } = abrirJanela({ avisoJaAceito: true });
    escolher(video());
    tela.rerender(<Pagina avisoJaAceito desligado/>);
    expect(screen.getByRole("button", { name: "Enviar" })).toBeDisabled();
    fireEvent.submit(screen.getByRole("button", { name: "Enviar" }).closest("form")!);
    expect(aoEnviar).not.toHaveBeenCalled();
    tela.unmount();
    render(<Pagina desligado/>);
    expect(screen.getByRole("button", { name: "Enviar arquivo" })).toBeDisabled();
  });

  it.each(["en", "ar", "de", "ja"])("a janela sai no idioma da tela (%s), sem sobrar português", async idioma => {
    await act(async () => { await i18n.changeLanguage(idioma); });
    render(<Pagina/>);
    fireEvent.click(screen.getByRole("button", { name: i18n.t("meetings.uploadFile.openButton") }));
    const janela = screen.getByRole("dialog");
    expect(janela).toHaveTextContent(i18n.t("meetings.uploadFile.dialogIntro"));
    expect(janela).not.toHaveTextContent(/Escolha|Idioma falado|Cancelar/);
  });
});
