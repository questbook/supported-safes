import { ethers } from "ethers"
import { getCeloTokenUSDRate } from "./tokenConversionUtils"

// ERC20 ABI for transfer function
const erc20ABI = [
	{
		"constant": false,
		"inputs": [
			{ "name": "_to", "type": "address" },
			{ "name": "_value", "type": "uint256" }
		],
		"name": "transfer",
		"outputs": [{ "name": "", "type": "bool" }],
		"type": "function"
	}
] as const


export const encodeTransactionData = (recipientAddress: string, fundAmount: string, rewardAssetDecimals: number, workspaceId: number, grantAddress: string, applicationId: number) =>  {
    const ERC20Interface = new ethers.utils.Interface(erc20ABI)
   let txData = ERC20Interface.encodeFunctionData('transfer', [
        recipientAddress,
        ethers.utils.parseUnits(fundAmount, rewardAssetDecimals)
    ])

	txData = txData + ethers.utils.hexZeroPad(ethers.utils.hexlify(workspaceId), 32).slice(2) + ethers.utils.hexZeroPad(ethers.utils.hexlify(grantAddress), 32).slice(2) + ethers.utils.hexZeroPad(ethers.utils.hexlify(applicationId), 32).slice(2) + ethers.utils.hexZeroPad(ethers.utils.hexlify('0x5175657374626f6f6b'), 32).slice(2)

    return txData
}

export const createEVMMetaTransactions = async (workspaceId: string, grantAddress: string, workspaceSafeChainId: string , gnosisBatchData: any): Promise<any[]> => {
		const celoTokensUSDRateMapping = await (await getCeloTokenUSDRate()).data;
		const readyTxs = gnosisBatchData.map((data: any) => {
			let tokenUSDRate: number = 1
			if(workspaceSafeChainId === '42220') {
				const tokenSelected = data.selectedToken?.tokenName?.toLowerCase()
				if(tokenSelected === 'cusd') {
					tokenUSDRate = celoTokensUSDRateMapping['celo-dollar'].usd
				} else if(tokenSelected === 'ceuro') {
					tokenUSDRate = celoTokensUSDRateMapping['celo-euro'].usd
				} else if(tokenSelected === 'tether') {
					tokenUSDRate = celoTokensUSDRateMapping['tether'].usd
				} else if(tokenSelected === 'spcusd') {
					tokenUSDRate = 0
				} else if(tokenSelected === 'spCELO') {
					tokenUSDRate = 0
				} else if(tokenSelected === 'USDC'){
					tokenUSDRate = 1
				}
			} else {
				tokenUSDRate = data.selectedToken.info.fiatConversion > 0 ? data.selectedToken.info.fiatConversion : 1
			}

			const rewardAssetDecimals = data.selectedToken.info.decimals
			const rewardAssetAddress = data.selectedToken.info.tokenAddress
			// Arc's native coin is USDC with 18 decimals. Payouts are in 6-decimal USDC, so round there to avoid paying rounding dust.
			const precision = workspaceSafeChainId === '5042' ? Math.min(6, rewardAssetDecimals) : rewardAssetDecimals
			const usdToToken = (data.amount / tokenUSDRate).toFixed(precision)
			const txData = encodeTransactionData(data.to, (usdToToken.toString()), rewardAssetDecimals, parseInt(workspaceId, 16), grantAddress, data.applicationId)
			const tx = 
			{
				to: data?.selectedToken?.isNative ? ethers.utils.getAddress(data.to) : ethers.utils.getAddress(rewardAssetAddress),
				data: data?.selectedToken?.isNative ? '0x' :  txData,
				value: data?.selectedToken?.isNative ? ethers.utils.parseUnits(usdToToken.toString(), data?.selectedToken.info.decimals).toString() : '0'
			}
			const value = data?.selectedToken?.isNative ? ethers.utils.parseUnits(usdToToken.toString(), data?.selectedToken.info.decimals).toString() : '0'
			return tx
		})

		return readyTxs
	}