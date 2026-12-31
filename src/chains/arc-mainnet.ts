import { gnosis } from "../safes/gnosis";

export class ArcMainnet extends gnosis {
    chainName: string;
    chainLogo: string;
    safeLogo: string;

    constructor(safeAddress: string, apiKey?: string) {
        super(5042, 'https://api.safe.global/tx-service/arc/', safeAddress, apiKey);
        this.chainName = 'Arc'
        this.chainLogo = 'https://safe-transaction-assets.safe.global/chains/5042/chain_logo.png'
        this.safeLogo = '/safes_icons/safe.svg'
    }

    getChainId(){
        return this.chainId
    }

    getChainName(){
        return this.chainName
    }

    getIsEvm(){
        return true;
    }
    getIsTon(){
        return false
    }
}
