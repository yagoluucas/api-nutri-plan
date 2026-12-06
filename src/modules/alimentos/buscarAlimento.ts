import { obterAlimento, pesquisarAlimentos } from './catalogo.js';
import { NextFunction, Request, Response, Router } from 'express';
import { isValidString } from '../../utils/utils.js';
import { authMiddleware } from '../../middlewares/auth.js';
import { IErrorCause } from '../../interfaces/errors/erros.js';

const DEFAULT_AUTOCOMPLETE_LIMIT = 50;
const MAX_AUTOCOMPLETE_LIMIT = 50;
function parsePositiveInteger(value: unknown, defaultValue: number): number {
    if (Array.isArray(value)) {
        return parsePositiveInteger(value[0], defaultValue);
    }

    const parsedValue = Number(value);

    if (!Number.isInteger(parsedValue) || parsedValue < 1) {
        return defaultValue;
    }

    return parsedValue;
}

function parseAutocompleteLimit(value: unknown): number {
    return Math.min(parsePositiveInteger(value, DEFAULT_AUTOCOMPLETE_LIMIT), MAX_AUTOCOMPLETE_LIMIT);
}

async function buscarAlimentoPeloCodigo(req: Request, res: Response, next: NextFunction) {

    const foodCode = req.query?.foodCode;

    if (!isValidString(foodCode)) {
        next(new Error("Código do alimento inválido", { cause: { cause: "Invalid Query Param" } as IErrorCause }));
        return;
    }

    try {
        const alimento = await obterAlimento(foodCode);
        if (!alimento) {
            next(new Error("Alimento não encontrado", { cause: { cause: "Not Found", statusCode: 404 } as IErrorCause }));
            return;
        }

        return {
            message: "Alimento encontrado com sucesso",
            error: false,
            statusCode: 200,
            alimentos: [alimento]
        };
    } catch (error) {
        console.log(`[Buscar Alimento Pelo Código] - Error: ${error}`)
        next(error);
    }
}

async function buscaAlimentoAutoComplete(req: Request, res: Response, next: NextFunction) {
    const foodName = req.query.foodName;

    if (!isValidString(foodName)) {
        next(new Error("Nome do alimento não informado", { cause: { cause: "Invalid Query Param" } as IErrorCause }));
        return;
    }

    const page = parsePositiveInteger(req.query.page, 1);
    const limit = parseAutocompleteLimit(req.query.limit);
    try {
        const alimentos = await pesquisarAlimentos(foodName, page, limit);
        if (alimentos.length === 0) {
            next(new Error("Erro ao validar alimentos ou nenhum encontrado", { cause: { cause: "Not Found", statusCode: 404 } as IErrorCause }));
            return;
        }

        const hasNextPage = alimentos.length > limit;
        const alimentosPaginaAtual = alimentos.slice(0, limit);

        return {
            message: "Alimentos recuperados com sucesso",
            error: false,
            statusCode: 200,
            qtdAlimentosEncontrados: alimentosPaginaAtual.length,
            page,
            hasNextPage,
            alimentos: alimentosPaginaAtual.map((alimento) => {
                return {
                    codigoAlimento: alimento.codigoAlimento,
                    nomeAlimento: alimento.nomeAlimento
                }
            })
        };
    } catch (error) {
        console.log(`[Buscar Alimento AutoComplete] - Error: ${error}`)
        next(error);
    }
}

// Criação das rotas
const recuperarAlimentosRouter = Router();

recuperarAlimentosRouter.get('/', authMiddleware, async (req, res, next) => {
    const result = await buscarAlimentoPeloCodigo(req, res, next);
    if (result) {
        return res.status(result.statusCode).json(result);
    }
});

recuperarAlimentosRouter.get('/autocomplete', authMiddleware, async (req, res, next) => {
    const result = await buscaAlimentoAutoComplete(req, res, next);
    if (result) {
        return res.status(result.statusCode).json(result);
    }
});

export { recuperarAlimentosRouter };
