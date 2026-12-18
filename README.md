# Keel · personal finance

A private, local-first personal finance app. Keel brings investments, bank accounts, savings and spending together in one place, and explains where your money's growth came from. Your data never leaves your computer.

**[Try the live demo](https://keel-personal-finance.vercel.app)**: made-up data for a fictional person. Nothing you do there leaves your browser.

![Keel overview](screenshot.png)

## What it does

- **Net worth over time:** investments, bank accounts and savings in one line. Banks only share today's balance, so past balances are rebuilt from your transactions.
- **Where your growth came from:** splits the change in net worth into what you saved from your pay, other money in, ETF gains and interest on savings. The four parts add up exactly.
- **Investments:** positions, profit and yearly return (XIRR), plus a "What if I sell?" calculator using the Spanish savings-tax brackets and oldest-shares-first rule.
- **Spending:** money in vs. out per month (click a month to see its categories), spending by category, and a searchable list of every transaction.
- **Import from any bank:** CSV in any language or layout, Excel files old and new (.xlsx, .xls), OFX/QFX, QIF and CAMT.053. The first file from a bank is checked once in a set-up sheet; later files are read the same way. In the demo you can try it with your own bank's file: it's read in your browser and never uploaded.
- **Data health:** checks that catch a missing transaction, an old statement, or trades that don't match the money sent to the broker.

## How it works

- Runs on your own Windows computer: one web page in an Edge app window, with small PowerShell scripts doing the rest. No server, no account, no tracking.
- Bank accounts connect **read-only** through [Enable Banking](https://enablebanking.com) (EU open banking, PSD2). It can see balances and transactions but can never move money.
- Fund prices come from Yahoo Finance; trades come from the broker's export file (DEGIRO) or are typed in.
- Categories are edited in an Excel file that the app keeps in sync, and it learns from your choices: a shop you always put in the same category gets it automatically.
- Every change is backed up, and earlier versions of the app can be restored from Settings.

## This repository

This repository holds the public demo: the real app, running on generated data (`demo-data.js`) instead of real bank and broker files. The dates move with the day you visit, so it always looks current. Buttons that need the computer, like importing a bank statement or opening Excel, explain what they do instead.

Designed and built with AI assistance.
