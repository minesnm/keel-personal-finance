# Keel · personal finance

A private, local-first personal finance app. Keel brings investments, bank accounts, savings and spending together in one place, and explains where your money's growth came from. Your data never leaves your computer.

**[Try the live demo](https://keel-personal-finance.vercel.app)**: made-up data for a fictional person. Nothing you do there leaves your browser.

![Keel overview](screenshot.png)

## What it does

- **Net worth over time:** investments, bank accounts and savings in one line. Banks only share today's balance, so past balances are rebuilt from your transactions.
- **Where your growth came from:** one plain sentence, then the change in net worth split into what you saved, money from others, your investments and interest on savings. The parts add up exactly, for any period or a whole year.
- **Investments:** positions, profit and yearly return (XIRR), plus a "What if I sell?" calculator using the Spanish savings-tax brackets and oldest-shares-first rule.
- **Spending:** one month at a time compared with a usual month, or a whole year compared with the year before, with the categories that changed most. Plus money in vs. out, regular payments, and a searchable list of every transaction.
- **Import from any bank:** CSV in any language or layout, Excel files old and new (.xlsx, .xls), OFX/QFX, QIF and CAMT.053. The first file from a bank is checked once in a set-up sheet; later files are read the same way. In the demo you can try it with your own bank's file: it's read in your browser and never uploaded.
- **Data health:** checks that catch a missing transaction, an old statement, or trades that don't match the money sent to the broker.

## How it works

- Runs on your own Windows computer: one web page in an Edge app window, with small PowerShell scripts doing the rest. No server, no account, no tracking.
- Bank accounts connect **read-only** through [Enable Banking](https://enablebanking.com) (EU open banking, PSD2). It can see balances and transactions but can never move money.
- Fund prices come from Yahoo Finance; trades come from the broker's export file (DEGIRO) or are typed in.
- Categories can be changed in the app or in an Excel file it keeps in sync, and it learns from your choices: a shop you always put in the same category gets it automatically.
- Every change is backed up, earlier versions of the app can be restored from Settings, and an optional weekly backup goes to OneDrive encrypted with your own password.

## This repository

This repository holds the public demo: the real app, running on generated data (`demo-data.js`) instead of real bank and broker files. The dates move with the day you visit, so it always looks current. Buttons that need the computer, like importing a bank statement or opening Excel, explain what they do instead.

Designed and built with AI assistance.
