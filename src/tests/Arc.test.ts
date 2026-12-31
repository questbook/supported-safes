import axios from "axios";
import { ethers } from "ethers";
import { SupportedPayouts } from "../index";
import { gnosis } from "../safes/gnosis";
import { createEVMMetaTransactions } from "../utils/gnosisUtils";

jest.mock("axios");
const mockedAxios = axios as jest.Mocked<typeof axios>;

const SAFE = "0xfb1bffC9d739B8D520DaF37dF666da4C687191EA";
const PAYEE = "0x00000000000000000000000000000000000000B1";
const USDC = "0x3600000000000000000000000000000000000000";
const nativeUsdc = { tokenName: "USDC", isNative: true, info: { decimals: 18, tokenAddress: ethers.constants.AddressZero, fiatConversion: 1 } };
const erc20Usdc = { tokenName: "USDC", isNative: false, info: { decimals: 6, tokenAddress: USDC, fiatConversion: 1 } };
const payout = (amount: number, selectedToken: any = nativeUsdc) => ({ to: PAYEE, amount, applicationId: 1, selectedToken });
const EXTRA = JSON.stringify({ workspaceId: "0x01", grantAddress: "0x01" });

// A throwaway wallet that behaves like a browser wallet connected to `chainId`.
const makeWallet = (chainId: number) => {
    const signer = ethers.Wallet.createRandom();
    return {
        signer,
        request: async ({ method, params }: any) => {
            if (method === "eth_requestAccounts" || method === "eth_accounts") return [signer.address];
            if (method === "eth_chainId") return ethers.utils.hexValue(chainId);
            if (method === "net_version") return String(chainId);
            if (method === "eth_signTypedData_v4") {
                const { domain, types, message } = JSON.parse(params[1]);
                delete types.EIP712Domain;
                return signer._signTypedData(domain, types, message);
            }
            throw new Error(`unexpected ${method}`);
        },
    };
};

const mockSafeApi = (owners: string[] = []) => {
    mockedAxios.get.mockImplementation(async (url: string) => {
        if (url.includes("multisig-transactions")) return { data: { count: 0 } };
        return { data: { nonce: 7, owners } };
    });
    mockedAxios.post.mockResolvedValue({ data: {} });
};

beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, "log").mockImplementation(() => undefined);
    jest.spyOn(console, "error").mockImplementation(() => undefined);
});

test("Arc is a supported EVM safe", () => {
    const safe: any = new SupportedPayouts().getSafe(5042, SAFE);
    expect(safe.getChainId()).toBe(5042);
    expect(safe.getChainName()).toBe("Arc");
    expect(safe.getIsEvm()).toBe(true);
});

test("an unknown chain is refused instead of being looked up on Ethereum", async () => {
    mockSafeApi([PAYEE]);
    await expect(new gnosis(999, "", SAFE).getOwners()).rejects.toThrow("does not support chain 999");
    expect(mockedAxios.get).not.toHaveBeenCalled();
});

test.each([[1500, "1500"], [0.1, "0.1"], [1000.1, "1000.1"], [2333.33, "2333.33"], [0.000001, "0.000001"]])("native USDC payout of %s uses 18 decimals exactly", async (amount, exact) => {
    const [tx] = await createEVMMetaTransactions("0x01", "0x01", "5042", [payout(amount)]);
    expect(tx).toEqual({ to: ethers.utils.getAddress(PAYEE), data: "0x", value: ethers.utils.parseUnits(exact, 18).toString() });
});

test("USDC contract payout uses 6 decimals", async () => {
    const [tx] = await createEVMMetaTransactions("0x01", "0x01", "5042", [payout(1500, erc20Usdc)]);
    const [to, value] = ethers.utils.defaultAbiCoder.decode(["address", "uint256"], ethers.utils.hexDataSlice(tx.data, 4));
    expect(tx.to).toBe(USDC);
    expect(tx.value).toBe("0");
    expect(to).toBe(ethers.utils.getAddress(PAYEE));
    expect(value.toString()).toBe("1500000000");
});

test("the balance is not counted twice", async () => {
    mockedAxios.get.mockResolvedValue({ data: { items: [
        { balance: ethers.utils.parseUnits("50", 18).toString(), fiatBalance: "50", fiatConversion: "1", tokenInfo: { type: "NATIVE_TOKEN", symbol: "USDC", decimals: 18, address: ethers.constants.AddressZero } },
        { balance: "50000000", fiatBalance: "50", fiatConversion: "1", tokenInfo: { type: "ERC20", symbol: "USDC", decimals: 6, address: USDC } },
        { balance: "2000000", fiatBalance: "2.2", fiatConversion: "1.1", tokenInfo: { type: "ERC20", symbol: "EURC", decimals: 6, address: PAYEE } },
    ] } });
    const { value } = await new SupportedPayouts().getSafe(5042, SAFE).getTokenAndbalance() as any;
    expect(value.map((t: any) => [t.tokenName, t.isNative, t.usdValueAmount])).toEqual([["USDC", true, 50], ["EURC", false, 2.2]]);
});

test("proposes to Arc's Safe service with a valid owner signature", async () => {
    mockSafeApi();
    const wallet = makeWallet(5042);
    const hash = await new SupportedPayouts().getSafe(5042, SAFE).proposeTransactions(EXTRA, [payout(1500)], wallet as any);
    const [url, body] = mockedAxios.post.mock.calls[0] as [string, any];
    expect(url).toBe(`https://api.safe.global/tx-service/arc/api/v1/safes/${SAFE}/multisig-transactions`);
    expect(mockedAxios.get.mock.calls.every(([u]) => (u as string).startsWith("https://api.safe.global/tx-service/arc/"))).toBe(true);
    expect(body).toMatchObject({ to: ethers.utils.getAddress(PAYEE), value: ethers.utils.parseUnits("1500", 18).toString(), data: "0x", operation: 0, nonce: 7, safeTxHash: hash });
    expect(ethers.utils.recoverAddress(hash as string, body.signature)).toBe(wallet.signer.address);
});

test("a wallet on another chain cannot propose or be verified as an owner", async () => {
    const wallet = makeWallet(137);
    mockSafeApi([wallet.signer.address]);
    const safe = new SupportedPayouts().getSafe(5042, SAFE) as any;
    expect(await safe.proposeTransactions(EXTRA, [payout(1)], wallet)).toEqual({ error: "you're on the wrong chain" });
    expect(await safe.isOwner(wallet.signer.address, wallet)).toBe(false);
    expect(mockedAxios.post).not.toHaveBeenCalled();
});

test("only a real owner is verified", async () => {
    const wallet = makeWallet(5042);
    const safe = new SupportedPayouts().getSafe(5042, SAFE) as any;
    mockSafeApi([wallet.signer.address]);
    expect(await safe.isOwner(wallet.signer.address, wallet)).toBe(true);
    mockSafeApi([PAYEE]);
    expect(await safe.isOwner(wallet.signer.address, wallet)).toBe(false);
});
