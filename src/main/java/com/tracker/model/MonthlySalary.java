package com.tracker.model;

import jakarta.persistence.*;

@Entity
@Table(name = "monthly_salaries")
public class MonthlySalary {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    private int budgetYear;
    private int budgetMonth;
    private Double salaryAmount;

    public MonthlySalary() {}

    public MonthlySalary(int budgetYear, int budgetMonth, Double salaryAmount) {
        this.budgetYear = budgetYear;
        this.budgetMonth = budgetMonth;
        this.salaryAmount = salaryAmount;
    }

    // Getters and Setters
    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

    public int getBudgetYear() { return budgetYear; }
    public void setBudgetYear(int budgetYear) { this.budgetYear = budgetYear; }

    public int getBudgetMonth() { return budgetMonth; }
    public void setBudgetMonth(int budgetMonth) { this.budgetMonth = budgetMonth; }

    public Double getSalaryAmount() { return salaryAmount; }
    public void setSalaryAmount(Double salaryAmount) { this.salaryAmount = salaryAmount; }
}